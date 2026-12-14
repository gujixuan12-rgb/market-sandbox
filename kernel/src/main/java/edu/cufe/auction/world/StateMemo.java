package edu.cufe.auction.world;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.core.ObjectCodec;
import com.fasterxml.jackson.databind.BeanDescription;
import com.fasterxml.jackson.databind.BeanProperty;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationConfig;
import com.fasterxml.jackson.databind.SerializerProvider;
import com.fasterxml.jackson.databind.jsontype.TypeSerializer;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.BooleanNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.NullNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.ser.BeanSerializerModifier;
import com.fasterxml.jackson.databind.ser.ContextualSerializer;
import com.fasterxml.jackson.databind.ser.PropertyWriter;
import com.fasterxml.jackson.databind.ser.ResolvableSerializer;
import com.fasterxml.jackson.databind.type.CollectionType;
import com.fasterxml.jackson.databind.type.MapType;
import com.fasterxml.jackson.databind.util.NameTransformer;
import com.fasterxml.jackson.databind.util.TokenBuffer;

import java.io.IOException;
import java.lang.ref.ReferenceQueue;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * 状态树的记忆化构建（只用于长跑档的快速状态编码）。
 *
 * <p>世界状态是不可变对象：一次提交只换掉被改动的那几层容器，其余记录、列表、映射原样沿用。
 * 这里按对象身份记住每个记录、列表、映射上一次写出的规范子树，没变的直接复用，
 * 所以每次提交要做的工作只和“这一步改了什么”有关，不随历史变长。</p>
 *
 * <p>写出的规范树与 {@link StateDeltaCodec} 原来的整份写出逐节点相同（可用启动参数
 * {@code -Dworld.state.fastCheck=N} 每 N 次提交与原算法对照一次）。</p>
 */
final class StateMemo {
    private static final JsonNodeFactory FACTORY = JsonNodeFactory.withExactBigDecimals(true);
    private static final Map<ObjectMapper, ObjectMapper> MAPPERS = new IdentityHashMap<>();
    private static final ReferenceQueue<Object> QUEUE = new ReferenceQueue<>();
    private static final HashMap<Key, Entry> CACHE = new HashMap<>();
    /** 已编码状态树的结果摘要：先按树的身份找，重开后按运行和位置找。 */
    private static final HashMap<Key, String> TREE_DIGEST = new HashMap<>();
    private static final Map<String, String> POSITION_DIGEST = new java.util.LinkedHashMap<>(64, 0.75f, false) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> eldest) { return size() > 64; }
    };
    static long hits, misses, appended, rebuiltLargeMaps, appendedLists;
    /** 列表追加的快速路径；-Dworld.state.appendLists=false 可关掉，退回整份重写（用来对照）。 */
    static final boolean APPEND_LISTS = !"false".equals(System.getProperty("world.state.appendLists"));
    /** 调试：各类型未命中的次数和重建耗时（纳秒），由 -Dworld.state.fastTrace=true 定期打印后清零。 */
    static final Map<String, long[]> MISS_BY = new HashMap<>();
    static final boolean TRACE = Boolean.getBoolean("world.state.fastTrace");

    static synchronized String missReport() {
        List<Map.Entry<String, long[]>> rows = new ArrayList<>(MISS_BY.entrySet());
        rows.sort((a, b) -> Long.compare(b.getValue()[1], a.getValue()[1]));
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < Math.min(14, rows.size()); i++)
            text.append("\n    ").append(rows.get(i).getKey()).append(" 次数 ").append(rows.get(i).getValue()[0])
                    .append(" 耗时 ").append(rows.get(i).getValue()[1] / 1_000_000).append("ms 最大规模 ").append(rows.get(i).getValue()[2]);
        MISS_BY.clear();
        return text.toString();
    }

    private StateMemo() { }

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

    private record Entry(Object owner, JsonNode node) { }

    private static final class Buffer extends TokenBuffer {
        Buffer(ObjectCodec codec) { super(codec, false); }
    }

    private static void expunge() {
        Object dead;
        while ((dead = QUEUE.poll()) != null) {
            CACHE.remove(dead);
            TREE_DIGEST.remove(dead);
        }
    }

    /** @return 状态对象的规范树；未变的部分与上一次返回的是同一批节点 */
    static synchronized JsonNode tree(ObjectMapper writer, Object state) throws IOException {
        if (state == null) return NullNode.instance;
        ObjectMapper memo = MAPPERS.get(writer);
        if (memo == null) {
            memo = writer.copy().registerModule(new SimpleModule("state-memo").setSerializerModifier(new Modifier()));
            MAPPERS.put(writer, memo);
        }
        expunge();
        try (Buffer buffer = new Buffer(memo)) {
            memo.writeValue(buffer, state);
            try (JsonParser parser = buffer.asParser()) {
                parser.nextToken();
                return read(parser);
            }
        }
    }

    static synchronized void rememberDigest(JsonNode tree, String runId, long position, String digest) {
        if (tree != null && tree.isContainerNode()) TREE_DIGEST.put(new Key(tree, QUEUE), digest);
        POSITION_DIGEST.put(runId + "@" + position, digest);
    }

    static synchronized String knownDigest(JsonNode tree, String runId, long position) {
        String byTree = tree == null ? null : TREE_DIGEST.get(new Key(tree, null));
        return byTree != null ? byTree : POSITION_DIGEST.get(runId + "@" + position);
    }

    /** 把写出的记号流读成规范树：对象键排序，嵌入的已规范子树原样接上，数字沿用原读取规则。 */
    private static JsonNode read(JsonParser parser) throws IOException {
        JsonToken token = parser.currentToken();
        if (token == null) return NullNode.instance;
        switch (token) {
            case START_OBJECT: {
                ArrayList<String> names = new ArrayList<>();
                ArrayList<JsonNode> values = new ArrayList<>();
                boolean sorted = true;
                String prior = null;
                while (parser.nextToken() == JsonToken.FIELD_NAME) {
                    String name = parser.currentName();
                    parser.nextToken();
                    JsonNode value = read(parser);
                    if (prior != null && prior.compareTo(name) >= 0) sorted = false;
                    names.add(name);
                    values.add(value);
                    prior = name;
                }
                ObjectNode node = FACTORY.objectNode();
                if (sorted) {
                    for (int i = 0; i < names.size(); i++) node.set(names.get(i), values.get(i));
                } else {
                    TreeMap<String, JsonNode> ordered = new TreeMap<>();
                    for (int i = 0; i < names.size(); i++) ordered.put(names.get(i), values.get(i));
                    ordered.forEach(node::set);
                }
                return node;
            }
            case START_ARRAY: {
                ArrayNode node = FACTORY.arrayNode();
                while (parser.nextToken() != JsonToken.END_ARRAY) node.add(read(parser));
                return node;
            }
            case VALUE_EMBEDDED_OBJECT: {
                Object embedded = parser.getEmbeddedObject();
                if (embedded instanceof JsonNode node) return node;
                if (embedded == null) return NullNode.instance;
                return StateDeltaCodec.canonicalNode(StateDeltaCodec.reader().readTree(parser));
            }
            case VALUE_STRING:
                return FACTORY.textNode(parser.getText());
            case VALUE_TRUE:
                return BooleanNode.TRUE;
            case VALUE_FALSE:
                return BooleanNode.FALSE;
            case VALUE_NULL:
                return NullNode.instance;
            default:
                return StateDeltaCodec.canonicalNode(StateDeltaCodec.reader().readTree(parser));
        }
    }

    private static final class Modifier extends BeanSerializerModifier {
        @Override
        public JsonSerializer<?> modifySerializer(SerializationConfig config, BeanDescription description, JsonSerializer<?> serializer) {
            Class<?> type = description.getBeanClass();
            return type.getName().startsWith("edu.cufe.auction.") && !type.isEnum() ? new Memo(serializer, false) : serializer;
        }

        @Override
        public JsonSerializer<?> modifyMapSerializer(SerializationConfig config, MapType type, BeanDescription description, JsonSerializer<?> serializer) {
            return new Memo(serializer, true);
        }

        @Override
        public JsonSerializer<?> modifyCollectionSerializer(SerializationConfig config, CollectionType type, BeanDescription description, JsonSerializer<?> serializer) {
            return new Memo(serializer, false);
        }
    }

    /** 按对象身份记住写出结果的包装；只在写入本类的缓冲区时生效，其它场合原样转交。 */
    private static final class Memo extends JsonSerializer<Object> implements ContextualSerializer, ResolvableSerializer {
        private final JsonSerializer<Object> delegate;
        private final boolean map;
        private WeakReference<Map<?, ?>> lastMap;
        private ObjectNode lastNode;
        /** 第九批：重开时再记前一次写出的映射及其规范节点（两字段共用一个写出器时交替使用）。 */
        private WeakReference<Map<?, ?>> priorMap;
        private ObjectNode priorNode;
        private WeakReference<List<?>> lastList;
        private ArrayNode lastArray;

        @SuppressWarnings("unchecked")
        Memo(JsonSerializer<?> delegate, boolean map) {
            this.delegate = (JsonSerializer<Object>) delegate;
            this.map = map;
        }

        @Override
        public void serialize(Object value, JsonGenerator generator, SerializerProvider provider) throws IOException {
            if (!(generator instanceof Buffer)) {
                delegate.serialize(value, generator, provider);
                return;
            }
            Entry entry = CACHE.get(new Key(value, null));
            JsonNode node = entry != null && entry.owner() == delegate ? entry.node() : null;
            if (node == null) {
                misses++;
                long started = TRACE ? System.nanoTime() : 0L;
                node = map ? appendedTo((Map<?, ?>) value, generator, provider)
                        : value instanceof List<?> list && APPEND_LISTS ? appendedList(list, generator, provider) : null;
                if (node == null) {
                    try (Buffer inner = new Buffer(generator.getCodec())) {
                        delegate.serialize(value, inner, provider);
                        try (JsonParser parser = inner.asParser()) {
                            parser.nextToken();
                            node = read(parser);
                        }
                    }
                    if (map && ((Map<?, ?>) value).size() > 5000) rebuiltLargeMaps++;
                }
                CACHE.put(new Key(value, QUEUE), new Entry(delegate, node));
                ReplayDecodeMemo.serialized(value, node);   // 第九批：重开时登记“这个节点解出来就是 value”（逐节点相同才登记）
                if (TRACE) {
                    long[] row = MISS_BY.computeIfAbsent(value.getClass().getName().replace("edu.cufe.auction.", "") + "<-" + delegate.getClass().getSimpleName(), key -> new long[3]);
                    row[0]++; row[1] += System.nanoTime() - started;
                    row[2] = Math.max(row[2], node.size());
                }
                if (map && node instanceof ObjectNode object) {
                    if (ReplayDecodeMemo.active() && lastMap != null && lastMap.get() != value) { priorMap = lastMap; priorNode = lastNode; }
                    lastMap = new WeakReference<>((Map<?, ?>) value);
                    lastNode = object;
                }
                if (!map && value instanceof List<?> list && node instanceof ArrayNode array) {
                    lastList = new WeakReference<>(list);
                    lastArray = array;
                }
            } else {
                hits++;
            }
            generator.writeEmbeddedObject(node);
        }

        /**
         * 只在末尾多出几项的映射（新映射是旧映射的拷贝再追加）：沿用旧的规范节点，只把新项按键序并进去。
         * 认不出这种形状就返回 null，由调用方整份重写。
         */
        private JsonNode appendedTo(Map<?, ?> value, JsonGenerator generator, SerializerProvider provider) throws IOException {
            JsonNode found = appendedTo(value, generator, provider, lastMap == null ? null : lastMap.get(), lastNode);
            if (found == null && ReplayDecodeMemo.active()) {
                found = sortedMerge(value, generator, provider, lastMap == null ? null : lastMap.get(), lastNode);
                if (found == null && priorMap != null) found = sortedMerge(value, generator, provider, priorMap.get(), priorNode);
            }
            return found;
        }

        /**
         * 第九批（只在重开作用域内）：两张自然序有序表并排走一遍，旧项必须键相同、值是同一对象，沿用旧规范子节点；
         * 新键单独写出（与原追加快路径写新项的方法相同）。认不出就返回 null，由调用方整份重写。
         */
        private JsonNode sortedMerge(Map<?, ?> value, JsonGenerator generator, SerializerProvider provider,
                                     Map<?, ?> prior, ObjectNode priorNode) throws IOException {
            if (prior == null || priorNode == null || prior == value || !(value instanceof java.util.SortedMap<?, ?> now)
                    || !(prior instanceof java.util.SortedMap<?, ?> before) || now.comparator() != null || before.comparator() != null
                    || priorNode.size() != prior.size()) return null;
            Iterator<? extends Map.Entry<?, ?>> olds = before.entrySet().iterator();
            Iterator<Map.Entry<String, JsonNode>> nodes = priorNode.fields();
            Map.Entry<?, ?> old = olds.hasNext() ? olds.next() : null;
            Map.Entry<String, JsonNode> oldNode = old == null ? null : nodes.next();
            ObjectNode merged = FACTORY.objectNode();
            String previousKey = null;
            for (Map.Entry<?, ?> entry : now.entrySet()) {
                if (!(entry.getKey() instanceof String key) || entry.getValue() == null) return null;
                if (previousKey != null && previousKey.compareTo(key) >= 0) return null;
                previousKey = key;
                if (old != null) {
                    if (!(old.getKey() instanceof String oldKey) || !oldKey.equals(oldNode.getKey())) return null;
                    int order = oldKey.compareTo(key);
                    if (order < 0) return null;                       // 旧键在新映射里没有了
                    if (order == 0) {
                        if (old.getValue() != entry.getValue()) return null;   // 值换了对象：整份重写
                        merged.set(key, oldNode.getValue());
                        old = olds.hasNext() ? olds.next() : null;
                        oldNode = old == null ? null : nodes.next();
                        continue;
                    }
                }
                Object item = entry.getValue();
                JsonNode node;
                if (item instanceof String text) {
                    node = FACTORY.textNode(text);
                } else {
                    try (Buffer inner = new Buffer(generator.getCodec())) {
                        provider.findContentValueSerializer(item.getClass(), null).serialize(item, inner, provider);
                        try (JsonParser parser = inner.asParser()) {
                            parser.nextToken();
                            node = read(parser);
                        }
                    }
                }
                merged.set(key, node);
            }
            if (old != null) return null;
            appended++;
            return merged;
        }

        /** 以给定的旧映射和它的规范节点为底做原来的追加合并（参数 lastNode 遮住同名字段，方法体与原来相同）。 */
        private JsonNode appendedTo(Map<?, ?> value, JsonGenerator generator, SerializerProvider provider,
                                    Map<?, ?> prior, ObjectNode lastNode) throws IOException {
            if (prior == null || lastNode == null || prior.isEmpty() || prior.size() > value.size() || lastNode.size() != prior.size()) return null;
            Iterator<? extends Map.Entry<?, ?>> olds = prior.entrySet().iterator();
            Iterator<? extends Map.Entry<?, ?>> news = value.entrySet().iterator();
            while (olds.hasNext()) {
                Map.Entry<?, ?> before = olds.next();
                Map.Entry<?, ?> after = news.next();
                if (before.getKey() != after.getKey() || before.getValue() != after.getValue()) return null;
            }
            List<Map.Entry<String, JsonNode>> added = new ArrayList<>();
            while (news.hasNext()) {
                Map.Entry<?, ?> entry = news.next();
                if (!(entry.getKey() instanceof String key) || entry.getValue() == null || lastNode.has(key)) return null;
                Object item = entry.getValue();
                JsonNode node;
                if (item instanceof String text) {
                    node = FACTORY.textNode(text);
                } else {
                    try (Buffer inner = new Buffer(generator.getCodec())) {
                        provider.findContentValueSerializer(item.getClass(), null).serialize(item, inner, provider);
                        try (JsonParser parser = inner.asParser()) {
                            parser.nextToken();
                            node = read(parser);
                        }
                    }
                }
                added.add(Map.entry(key, node));
            }
            if (added.isEmpty()) return lastNode;
            added.sort(Map.Entry.comparingByKey());
            ObjectNode merged = FACTORY.objectNode();
            Iterator<Map.Entry<String, JsonNode>> fields = lastNode.fields();
            Map.Entry<String, JsonNode> field = fields.hasNext() ? fields.next() : null;
            int index = 0;
            while (field != null || index < added.size()) {
                if (index >= added.size() || field != null && field.getKey().compareTo(added.get(index).getKey()) < 0) {
                    merged.set(field.getKey(), field.getValue());
                    field = fields.hasNext() ? fields.next() : null;
                } else {
                    merged.set(added.get(index).getKey(), added.get(index).getValue());
                    index++;
                }
            }
            appended++;
            return merged;
        }

        /**
         * 只在末尾多出几项的列表（新列表是旧列表的拷贝再追加）：沿用旧的规范节点，新项用同一个列表写出器单独写出再接上。
         * 前面的每一项必须和上次是同一个对象，否则返回 null，由调用方整份重写。
         */
        private JsonNode appendedList(List<?> value, JsonGenerator generator, SerializerProvider provider) throws IOException {
            List<?> prior = lastList == null ? null : lastList.get();
            if (prior == null || lastArray == null || prior.isEmpty() || prior.size() > value.size() || lastArray.size() != prior.size()) return null;
            int count = prior.size();
            Iterator<?> olds = prior.iterator(), news = value.iterator();
            while (olds.hasNext()) if (olds.next() != news.next()) return null;
            if (count == value.size()) return lastArray;
            JsonNode tail;
            try (Buffer inner = new Buffer(generator.getCodec())) {
                delegate.serialize(value.subList(count, value.size()), inner, provider);
                try (JsonParser parser = inner.asParser()) {
                    parser.nextToken();
                    tail = read(parser);
                }
            }
            if (!(tail instanceof ArrayNode added) || added.size() != value.size() - count) return null;
            ArrayList<JsonNode> children = new ArrayList<>(value.size());
            lastArray.forEach(children::add);
            added.forEach(children::add);
            appendedLists++;
            return new ArrayNode(FACTORY, children);
        }

        @Override
        public void serializeWithType(Object value, JsonGenerator generator, SerializerProvider provider, TypeSerializer typeSerializer) throws IOException {
            delegate.serializeWithType(value, generator, provider, typeSerializer);
        }

        @Override
        public JsonSerializer<?> createContextual(SerializerProvider provider, BeanProperty property) throws JsonMappingException {
            JsonSerializer<?> contextual = delegate instanceof ContextualSerializer context ? context.createContextual(provider, property) : delegate;
            return contextual == delegate ? this : new Memo(contextual, map);
        }

        @Override
        public void resolve(SerializerProvider provider) throws JsonMappingException {
            if (delegate instanceof ResolvableSerializer resolvable) resolvable.resolve(provider);
        }

        @Override public boolean isEmpty(SerializerProvider provider, Object value) { return delegate.isEmpty(provider, value); }
        @Override public JsonSerializer<Object> unwrappingSerializer(NameTransformer unwrapper) { return delegate.unwrappingSerializer(unwrapper); }
        @Override public boolean isUnwrappingSerializer() { return delegate.isUnwrappingSerializer(); }
        @Override public boolean usesObjectId() { return delegate.usesObjectId(); }
        @Override public Class<Object> handledType() { return delegate.handledType(); }
        @Override public JsonSerializer<?> getDelegatee() { return delegate; }
        @Override public JsonSerializer<?> withFilterId(Object filterId) { return new Memo(delegate.withFilterId(filterId), map); }
        @Override public Iterator<PropertyWriter> properties() { return delegate.properties(); }
    }
}
