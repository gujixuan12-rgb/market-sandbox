package edu.cufe.auction.world;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.core.TreeNode;
import com.fasterxml.jackson.databind.BeanDescription;
import com.fasterxml.jackson.databind.BeanProperty;
import com.fasterxml.jackson.databind.DeserializationConfig;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.deser.BeanDeserializerModifier;
import com.fasterxml.jackson.databind.deser.ContextualDeserializer;
import com.fasterxml.jackson.databind.deser.ResolvableDeserializer;
import com.fasterxml.jackson.databind.deser.SettableBeanProperty;
import com.fasterxml.jackson.databind.deser.impl.ObjectIdReader;
import com.fasterxml.jackson.databind.jsontype.TypeDeserializer;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.BooleanNode;
import com.fasterxml.jackson.databind.node.MissingNode;
import com.fasterxml.jackson.databind.node.NullNode;
import com.fasterxml.jackson.databind.node.NumericNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.TextNode;
import com.fasterxml.jackson.databind.node.TreeTraversingParser;
import com.fasterxml.jackson.databind.type.CollectionType;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.fasterxml.jackson.databind.type.MapType;
import com.fasterxml.jackson.databind.util.AccessPattern;
import com.fasterxml.jackson.databind.util.NameTransformer;

import java.io.IOException;
import java.lang.ref.ReferenceQueue;
import java.lang.ref.WeakReference;
import java.util.Collection;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * 重开（逐帧恢复校验）时的增量解码：没变的状态子树沿用上一帧已解出的同一个不可变对象。
 *
 * <p>原来每一帧都把整份规范树用 Jackson 重新解成一个全新的 {@code WorldState}，历史越长越慢；
 * 新对象又让 {@link StateMemo} 的身份记忆全部落空，下一帧取前态规范树时也要整份重写。
 * 这里在同一次恢复里按<b>树节点身份 + 解码器身份</b>记住解码结果：</p>
 * <ul>
 *   <li>本帧新出现的节点（差量带来的）照原样完整解码，构造器校验照常执行；</li>
 *   <li>差量没有碰到的子树就是上一帧前态规范树里的同一批节点。它们由 {@link StateMemo} 从某个已解出的对象 V
 *       写出；只有当写出的节点与 V 当初解码所用的节点逐节点相同（{@link #sameTree}）时，才登记“这个节点解出来就是 V”。
 *       Jackson 解码是节点内容的确定函数，所以这时沿用 V 与重新解码得到的对象逐项相同。</li>
 * </ul>
 *
 * <p>开关：{@code -Dworld.replay.fast=false} 关掉，完全走原来的 {@code treeToValue}；
 * {@code -Dworld.replay.fastCheck=true} 每帧都再按原算法完整解一遍并逐项对照（另对照前态记忆树与整份重写），不一致即报错；
 * 可用 {@code -Dworld.replay.fastCheckFrom/To=位置} 只核对其中一段。
 * 只在恢复线程打开的作用域里生效，其它时候解码与写出都原样转交。</p>
 */
final class ReplayDecodeMemo implements AutoCloseable {
    static final boolean ENABLED = !"false".equals(System.getProperty("world.replay.fast"));
    static final boolean CHECK = Boolean.getBoolean("world.replay.fastCheck");
    /** 核对模式只核对这一段帧位置（含两端，默认全部）；用于在很长的存档上只对照其中一段。不影响正常校验。 */
    private static final long CHECK_FROM = Long.getLong("world.replay.fastCheckFrom", 1L);
    private static final long CHECK_TO = Long.getLong("world.replay.fastCheckTo", Long.MAX_VALUE);
    private static final boolean TRACE = Boolean.getBoolean("world.replay.fastTrace");
    private static final ThreadLocal<ReplayDecodeMemo> ACTIVE = new ThreadLocal<>();
    private static final Map<ObjectMapper, ObjectMapper> MAPPERS = new IdentityHashMap<>();
    /** 已打开作用域时 open() 返回的空作用域：嵌套调用沿用外层。 */
    private static final ReplayDecodeMemo NESTED = new ReplayDecodeMemo(false);

    private final boolean owner;
    private final HashMap<Key, Entry> cache = new HashMap<>();
    private final ReferenceQueue<Object> queue = new ReferenceQueue<>();
    /** 本帧完整解出的对象 → 解码所用的节点和解码器；下一帧取前态规范树时用来登记写出的节点，随后清空。 */
    private final IdentityHashMap<Object, Origin> pending = new IdentityHashMap<>();
    private final HashMap<String, long[]> missBy = new HashMap<>();
    /** 本作用域里最近建过的冻结集合 / 冻结有序表（见 {@link #sameFrozen}）。 */
    private final java.util.ArrayDeque<WeakReference<Object>> frozen = new java.util.ArrayDeque<>();
    private long frozenHits;
    private long hits, misses, registered, declined, frames, started = System.nanoTime();

    private ReplayDecodeMemo(boolean owner) { this.owner = owner; }

    /** 打开本线程的恢复作用域；关掉开关时返回 null（调用方照原路径走）。 */
    static ReplayDecodeMemo open() {
        if (!ENABLED) return null;
        if (ACTIVE.get() != null) return NESTED;
        ReplayDecodeMemo scope = new ReplayDecodeMemo(true);
        ACTIVE.set(scope);
        return scope;
    }

    static boolean active() { return ENABLED && ACTIVE.get() != null; }

    /** 暂停本线程的作用域（核对模式下跑原算法用），关闭时恢复。 */
    interface Paused extends AutoCloseable { @Override void close(); }

    static Paused pause() {
        ReplayDecodeMemo scope = ACTIVE.get();
        ACTIVE.remove();
        return () -> { if (scope != null) ACTIVE.set(scope); };
    }
    static boolean checking(long position) { return CHECK && position >= CHECK_FROM && position <= CHECK_TO && active(); }

    @Override public void close() {
        if (!owner) return;
        if (ACTIVE.get() == this) ACTIVE.remove();
        if (TRACE) System.err.println("[replay-fast] 帧 " + frames + "，沿用 " + hits + " 次，完整解码 " + misses + " 次，登记写出节点 "
                + registered + " 个（不同未登记 " + declined + "），沿用冻结集合 " + frozenHits + " 次，用时 " + (System.nanoTime() - started) / 1_000_000 + " ms");
        if (TRACE) missBy.entrySet().stream().sorted((a, b) -> Long.compare(b.getValue()[1], a.getValue()[1])).limit(25)
                .forEach(e -> System.err.println("[replay-fast]   完整解码 " + e.getKey() + " 次数 " + e.getValue()[0] + " 子项合计 " + e.getValue()[1]));
        cache.clear(); pending.clear(); frozen.clear();
    }

    /** 与 {@code mapper.treeToValue(tree, type)} 结果相同；树里没变的子树沿用上一帧解出的对象。 */
    static <T> T decode(ObjectMapper mapper, JsonNode tree, Class<T> type) throws IOException {
        ReplayDecodeMemo scope = ACTIVE.get();
        if (!ENABLED || scope == null) return mapper.treeToValue(tree, type);
        ObjectMapper memo;
        synchronized (MAPPERS) {
            memo = MAPPERS.get(mapper);
            if (memo == null) {
                memo = new MemoMapper(mapper);
                MAPPERS.put(mapper, memo);
            }
        }
        scope.pending.clear();
        scope.frames++;
        if (TRACE && scope.frames % 1000 == 0) System.err.println("[replay-fast] 已解 " + scope.frames + " 帧，用时 "
                + (System.nanoTime() - scope.started) / 1_000_000 + " ms，沿用 " + scope.hits + " 次，完整解码 " + scope.misses + " 次");
        return memo.treeToValue(tree, type);
    }

    /** {@link StateMemo} 新写出对象 value 的规范节点 node 时调用：value 是上一帧完整解出的，且节点逐个相同才登记。 */
    static void serialized(Object value, JsonNode node) {
        if (!ENABLED) return;
        ReplayDecodeMemo scope = ACTIVE.get();
        if (scope == null || scope.pending.isEmpty()) return;
        Origin origin = scope.pending.get(value);
        if (origin == null || origin.node() == node) return;
        if (sameTree(node, origin.node())) {
            scope.put(node, origin.owner(), value);
            scope.registered++;
        } else {
            scope.declined++;
        }
    }

    /**
     * 重开作用域内按内容找回刚建过的冻结集合（map=false）或冻结有序表（map=true）：大小相同，按各自的遍历顺序逐个比较，
     * 键 / 元素必须是同一对象或相等的字符串，表的值必须是同一对象。找不到返回 null。
     */
    static Object sameFrozen(Object input, boolean map) {
        ReplayDecodeMemo scope = ENABLED ? ACTIVE.get() : null;
        if (scope == null) return null;
        for (WeakReference<Object> reference : scope.frozen) {
            Object candidate = reference.get();
            if (candidate != null && sameContent(candidate, input, map)) {
                scope.frozenHits++;
                return candidate;
            }
        }
        return null;
    }

    /** 记下重开作用域里新建的冻结集合，最多 16 个。 */
    static void rememberFrozen(Object built) {
        ReplayDecodeMemo scope = ENABLED ? ACTIVE.get() : null;
        if (scope == null) return;
        scope.frozen.addFirst(new WeakReference<>(built));
        while (scope.frozen.size() > 16) scope.frozen.removeLast();
    }

    private static boolean sameKey(Object a, Object b) {
        return a == b || a instanceof String text && text.equals(b);
    }

    private static boolean sameContent(Object candidate, Object input, boolean map) {
        if (map) {
            if (!(candidate instanceof Map<?, ?> a) || !(input instanceof Map<?, ?> b) || a.size() != b.size()) return false;
            Iterator<? extends Map.Entry<?, ?>> left = a.entrySet().iterator(), right = b.entrySet().iterator();
            while (left.hasNext()) {
                Map.Entry<?, ?> x = left.next(), y = right.next();
                if (!sameKey(x.getKey(), y.getKey()) || x.getValue() != y.getValue()) return false;
            }
            return !right.hasNext();
        }
        if (!(candidate instanceof java.util.Set<?> a) || !(input instanceof java.util.Set<?> b) || a.size() != b.size()) return false;
        Iterator<?> left = a.iterator(), right = b.iterator();
        while (left.hasNext()) if (!sameKey(left.next(), right.next())) return false;
        return !right.hasNext();
    }

    private Object lookup(JsonNode node, JsonDeserializer<?> deserializer) {
        expunge();
        Entry entry = cache.get(new Key(node, null));
        if (entry == null || entry.owner() != deserializer) return null;
        return entry.value().get();
    }

    private void put(JsonNode node, JsonDeserializer<?> deserializer, Object value) {
        expunge();
        cache.put(new Key(node, queue), new Entry(deserializer, new WeakReference<>(value)));
    }

    private void expunge() {
        Object dead;
        while ((dead = queue.poll()) != null) cache.remove(dead);
    }

    /**
     * 两棵树逐节点相同（同一节点直接算相同）：节点类型、字段名和顺序、文本、数值（含小数位）都一致。
     * 认不出的节点类型一律算不同（只会少沿用，不会错沿用）。
     */
    static boolean sameTree(JsonNode a, JsonNode b) {
        if (a == b) return true;
        if (a == null || b == null || a.getClass() != b.getClass()) return false;
        if (a instanceof ObjectNode) {
            if (a.size() != b.size()) return false;
            Iterator<Map.Entry<String, JsonNode>> left = a.fields(), right = b.fields();
            while (left.hasNext()) {
                Map.Entry<String, JsonNode> x = left.next(), y = right.next();
                if (!x.getKey().equals(y.getKey()) || !sameTree(x.getValue(), y.getValue())) return false;
            }
            return true;
        }
        if (a instanceof ArrayNode) {
            if (a.size() != b.size()) return false;
            for (int i = 0; i < a.size(); i++) if (!sameTree(a.get(i), b.get(i))) return false;
            return true;
        }
        if (a instanceof TextNode) return a.textValue().equals(b.textValue());
        if (a instanceof NumericNode) return a.numberValue().equals(b.numberValue());
        if (a instanceof BooleanNode) return a.booleanValue() == b.booleanValue();
        return a instanceof NullNode || a instanceof MissingNode;
    }

    private static final class Key extends WeakReference<Object> {
        private final int hash;

        Key(Object referent, ReferenceQueue<Object> queue) {
            super(referent, queue);
            hash = System.identityHashCode(referent);
        }

        @Override public int hashCode() { return hash; }

        @Override public boolean equals(Object other) {
            if (this == other) return true;
            if (!(other instanceof Key key)) return false;
            Object mine = get();
            return mine != null && mine == key.get();
        }
    }

    private record Entry(JsonDeserializer<?> owner, WeakReference<Object> value) { }

    private record Origin(JsonNode node, JsonDeserializer<?> owner) { }

    /** 与原 mapper 配置相同，只多一层解码记忆，并用能报出当前容器节点的树读取器。 */
    private static final class MemoMapper extends ObjectMapper {
        MemoMapper(ObjectMapper source) {
            super(source);
            registerModule(new SimpleModule("replay-decode-memo").setDeserializerModifier(new Modifier()));
        }

        @Override public ObjectMapper copy() { throw new UnsupportedOperationException("重开解码记忆专用"); }

        @Override public JsonParser treeAsTokens(TreeNode n) {
            _assertNotNull("n", n);
            return new MemoParser((JsonNode) n, this, ACTIVE.get());
        }
    }

    /**
     * 与 {@link TreeTraversingParser} 逐记号相同，另外记下每个已进入的容器节点。
     * 对象字段的值在读到字段名时就是游标的当前节点；数组元素按游标序号取。认不出时停用记忆（原样转交）。
     */
    static final class MemoParser extends TreeTraversingParser {
        private final JsonNode root;
        private final ReplayDecodeMemo scope;
        private JsonNode[] stack = new JsonNode[32];
        private int depth;
        private boolean rootEntered, broken;

        MemoParser(JsonNode root, ObjectMapper codec, ReplayDecodeMemo scope) {
            super(root, codec);
            this.root = root;
            this.scope = scope;
            this.broken = scope == null;
        }

        @Override public JsonToken nextToken() throws IOException {
            JsonToken prior = currentToken();
            JsonNode upcoming = prior == JsonToken.FIELD_NAME ? currentNode() : null;
            JsonToken token = super.nextToken();
            if (token == JsonToken.START_OBJECT || token == JsonToken.START_ARRAY) {
                JsonNode entered = null;
                if (prior == JsonToken.FIELD_NAME) {
                    entered = upcoming;
                } else if (depth == 0) {
                    if (!rootEntered) entered = root;
                } else {
                    JsonNode parent = stack[depth - 1];
                    if (parent != null && parent.isArray()) entered = parent.get(getParsingContext().getParent().getCurrentIndex());
                }
                if (depth == 0) rootEntered = true;
                if (entered == null || (token == JsonToken.START_OBJECT ? !entered.isObject() : !entered.isArray())) {
                    broken = true;
                    entered = null;
                }
                if (depth == stack.length) stack = java.util.Arrays.copyOf(stack, depth * 2);
                stack[depth++] = entered;
            } else if (token == JsonToken.END_OBJECT || token == JsonToken.END_ARRAY) {
                if (depth > 0) stack[--depth] = null; else broken = true;
            }
            return token;
        }

        @Override public JsonParser skipChildren() throws IOException {
            JsonToken token = currentToken();
            super.skipChildren();
            if (token == JsonToken.START_OBJECT || token == JsonToken.START_ARRAY) {
                if (depth > 0) stack[--depth] = null; else broken = true;
            }
            return this;
        }

        @Override public void overrideCurrentName(String name) {
            broken = true;
            super.overrideCurrentName(name);
        }

        /** @return 当前记号是容器开头时对应的树节点；其它时候或认不出时为 null */
        JsonNode entered() {
            if (broken || depth == 0) return null;
            JsonToken token = currentToken();
            return token == JsonToken.START_OBJECT || token == JsonToken.START_ARRAY ? stack[depth - 1] : null;
        }
    }

    private static final class Modifier extends BeanDeserializerModifier {
        @Override
        public JsonDeserializer<?> modifyDeserializer(DeserializationConfig config, BeanDescription description, JsonDeserializer<?> deserializer) {
            Class<?> type = description.getBeanClass();
            return type.getName().startsWith("edu.cufe.auction.") && !type.isEnum() ? new Memo(deserializer) : deserializer;
        }

        @Override
        public JsonDeserializer<?> modifyMapDeserializer(DeserializationConfig config, MapType type, BeanDescription description, JsonDeserializer<?> deserializer) {
            return new Memo(deserializer);
        }

        @Override
        public JsonDeserializer<?> modifyCollectionDeserializer(DeserializationConfig config, CollectionType type, BeanDescription description, JsonDeserializer<?> deserializer) {
            return new Memo(deserializer);
        }
    }

    /** 按（节点身份、解码器身份）记住解码结果的包装；不在记忆读取器上时原样转交。 */
    private static final class Memo extends JsonDeserializer<Object> implements ContextualDeserializer, ResolvableDeserializer {
        private final JsonDeserializer<Object> delegate;

        @SuppressWarnings("unchecked")
        Memo(JsonDeserializer<?> delegate) { this.delegate = (JsonDeserializer<Object>) delegate; }

        @Override
        public Object deserialize(JsonParser parser, DeserializationContext context) throws IOException {
            if (parser instanceof MemoParser memo && memo.scope != null) {
                JsonNode node = memo.entered();
                if (node != null) {
                    ReplayDecodeMemo scope = memo.scope;
                    Object known = scope.lookup(node, delegate);
                    if (known != null) {
                        scope.hits++;
                        memo.skipChildren();
                        return known;
                    }
                    Object value = delegate.deserialize(parser, context);
                    if (value != null) {
                        scope.misses++;
                        if (TRACE) {
                            long[] row = scope.missBy.computeIfAbsent(String.valueOf(delegate.handledType()).replace("edu.cufe.auction.", "") + "@" + (parser.getParsingContext().getParent() == null ? "" : parser.getParsingContext().getParent().getCurrentName()), k -> new long[2]);
                            row[0]++; row[1] += node.size();
                        }
                        scope.put(node, delegate, value);
                        scope.pending.put(value, new Origin(node, delegate));
                    }
                    return value;
                }
            }
            return delegate.deserialize(parser, context);
        }

        @Override
        public Object deserialize(JsonParser parser, DeserializationContext context, Object intoValue) throws IOException {
            return delegate.deserialize(parser, context, intoValue);
        }

        @Override
        public Object deserializeWithType(JsonParser parser, DeserializationContext context, TypeDeserializer typeDeserializer) throws IOException {
            return delegate.deserializeWithType(parser, context, typeDeserializer);
        }

        @Override
        public Object deserializeWithType(JsonParser parser, DeserializationContext context, TypeDeserializer typeDeserializer, Object intoValue) throws IOException {
            return delegate.deserializeWithType(parser, context, typeDeserializer, intoValue);
        }

        @Override
        public JsonDeserializer<?> createContextual(DeserializationContext context, BeanProperty property) throws JsonMappingException {
            JsonDeserializer<?> contextual = delegate instanceof ContextualDeserializer c ? c.createContextual(context, property) : delegate;
            return contextual == delegate ? this : new Memo(contextual);
        }

        @Override
        public void resolve(DeserializationContext context) throws JsonMappingException {
            if (delegate instanceof ResolvableDeserializer resolvable) resolvable.resolve(context);
        }

        @Override public JsonDeserializer<Object> unwrappingDeserializer(NameTransformer unwrapper) { return delegate.unwrappingDeserializer(unwrapper); }
        @Override public JsonDeserializer<?> replaceDelegatee(JsonDeserializer<?> delegatee) {
            JsonDeserializer<?> replaced = delegate.replaceDelegatee(delegatee);
            return replaced == delegate ? this : new Memo(replaced);
        }
        @Override public Class<?> handledType() { return delegate.handledType(); }
        @Override public LogicalType logicalType() { return delegate.logicalType(); }
        @Override public boolean isCachable() { return delegate.isCachable(); }
        @Override public JsonDeserializer<?> getDelegatee() { return delegate; }
        @Override public Collection<Object> getKnownPropertyNames() { return delegate.getKnownPropertyNames(); }
        @Override public Object getNullValue(DeserializationContext context) throws JsonMappingException { return delegate.getNullValue(context); }
        @Override public AccessPattern getNullAccessPattern() { return delegate.getNullAccessPattern(); }
        @Override public Object getAbsentValue(DeserializationContext context) throws JsonMappingException { return delegate.getAbsentValue(context); }
        @Override public Object getEmptyValue(DeserializationContext context) throws JsonMappingException { return delegate.getEmptyValue(context); }
        @Override public AccessPattern getEmptyAccessPattern() { return delegate.getEmptyAccessPattern(); }
        @Override public ObjectIdReader getObjectIdReader() { return delegate.getObjectIdReader(); }
        @Override public SettableBeanProperty findBackReference(String name) { return delegate.findBackReference(name); }
        @Override public Boolean supportsUpdate(DeserializationConfig config) { return delegate.supportsUpdate(config); }
        @SuppressWarnings("deprecation") @Override public Object getNullValue() { return delegate.getNullValue(); }
        @SuppressWarnings("deprecation") @Override public Object getEmptyValue() { return delegate.getEmptyValue(); }
    }
}
