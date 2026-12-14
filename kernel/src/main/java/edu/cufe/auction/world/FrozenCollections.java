package edu.cufe.auction.world;

import java.util.AbstractMap;
import java.util.AbstractSet;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.SortedMap;
import java.util.TreeMap;

/**
 * 世界状态里只增不减的历史集合的冻结版本。
 *
 * <p>原来每建一个 {@code WorldState} 都把这些集合整份复制（{@code new TreeMap<>(...)}、{@code new LinkedHashSet<>(...)}），
 * 历史越长越慢。这里的集合一旦建成就不可能再变（内部容器不外泄、所有写操作都抛异常），
 * 所以下一个状态拿到的若已是冻结集合，就原样沿用。内容、键序、相等性、写出的 JSON 都和原来逐项相同。</p>
 */
final class FrozenCollections {
    private FrozenCollections() { }

    /** 已冻结的原样返回；否则按键排序复制一份再冻结（与原来的 {@code unmodifiableMap(new TreeMap<>(m))} 同内容同顺序）。 */
    @SuppressWarnings("unchecked")
    static <K, V> Map<K, V> sortedMap(Map<K, V> map) {
        if (map instanceof FrozenSortedMap<?, ?> frozen) return (Map<K, V>) frozen;
        if (ReplayDecodeMemo.active()) {   // 第九批：重开时内容相同的冻结表直接沿用；键已有序时线性建树
            Map<K, V> same = (Map<K, V>) ReplayDecodeMemo.sameFrozen(map, true);
            if (same != null) return same;
            Map<K, V> built = map instanceof java.util.LinkedHashMap<K, V> ordered && ascendingStringKeys(ordered)
                    ? new FrozenSortedMap<>(new TreeMap<>(new AscendingView<>(ordered))) : new FrozenSortedMap<>(new TreeMap<>(map));
            ReplayDecodeMemo.rememberFrozen(built);
            return built;
        }
        return new FrozenSortedMap<>(new TreeMap<>(map));
    }

    /** 第九批：全部键都是非空 String 且按 {@link String#compareTo} 严格递增。 */
    private static boolean ascendingStringKeys(Map<?, ?> map) {
        String prior = null;
        for (Object key : map.keySet()) {
            if (!(key instanceof String text) || prior != null && prior.compareTo(text) >= 0) return false;
            prior = text;
        }
        return true;
    }

    /**
     * 第九批：只供 {@code new TreeMap<>(SortedMap)} 读取的有序视图（自然序、按插入顺序遍历）。
     * 调用前已核对键严格递增，所以 TreeMap 按序建树的结果与逐个 put 完全相同。
     */
    private static final class AscendingView<K, V> extends AbstractMap<K, V> implements SortedMap<K, V> {
        private final Map<K, V> ordered;

        AscendingView(Map<K, V> ordered) { this.ordered = ordered; }

        @Override public Set<Map.Entry<K, V>> entrySet() { return ordered.entrySet(); }
        @Override public int size() { return ordered.size(); }
        @Override public Comparator<? super K> comparator() { return null; }
        @Override public SortedMap<K, V> subMap(K fromKey, K toKey) { throw new UnsupportedOperationException(); }
        @Override public SortedMap<K, V> headMap(K toKey) { throw new UnsupportedOperationException(); }
        @Override public SortedMap<K, V> tailMap(K fromKey) { throw new UnsupportedOperationException(); }
        @Override public K firstKey() { throw new UnsupportedOperationException(); }
        @Override public K lastKey() { throw new UnsupportedOperationException(); }
    }

    /** 已冻结的原样返回；否则按原顺序复制一份再冻结（与原来的 {@code unmodifiableSet(new LinkedHashSet<>(s))} 同内容同顺序）。 */
    @SuppressWarnings("unchecked")
    static <E> Set<E> orderedSet(Set<E> set) {
        if (set instanceof FrozenOrderedSet<?> frozen) return (Set<E>) frozen;
        if (ReplayDecodeMemo.active()) {   // 第九批：重开时内容和顺序都相同的冻结集合直接沿用
            Set<E> same = (Set<E>) ReplayDecodeMemo.sameFrozen(set, false);
            if (same != null) return same;
            Set<E> built = new FrozenOrderedSet<>(new LinkedHashSet<>(set));
            ReplayDecodeMemo.rememberFrozen(built);
            return built;
        }
        return new FrozenOrderedSet<>(new LinkedHashSet<>(set));
    }

    static final class FrozenSortedMap<K, V> extends AbstractMap<K, V> implements SortedMap<K, V> {
        private final TreeMap<K, V> inner;
        private final SortedMap<K, V> view;

        private FrozenSortedMap(TreeMap<K, V> inner) {
            this.inner = inner;
            this.view = Collections.unmodifiableSortedMap(inner);
        }

        @Override public int size() { return inner.size(); }
        @Override public boolean isEmpty() { return inner.isEmpty(); }
        @Override public boolean containsKey(Object key) { return inner.containsKey(key); }
        @Override public boolean containsValue(Object value) { return inner.containsValue(value); }
        @Override public V get(Object key) { return inner.get(key); }
        @Override public Set<Map.Entry<K, V>> entrySet() { return view.entrySet(); }
        @Override public Set<K> keySet() { return view.keySet(); }
        @Override public Collection<V> values() { return view.values(); }
        @Override public Comparator<? super K> comparator() { return inner.comparator(); }
        @Override public SortedMap<K, V> subMap(K fromKey, K toKey) { return view.subMap(fromKey, toKey); }
        @Override public SortedMap<K, V> headMap(K toKey) { return view.headMap(toKey); }
        @Override public SortedMap<K, V> tailMap(K fromKey) { return view.tailMap(fromKey); }
        @Override public K firstKey() { return inner.firstKey(); }
        @Override public K lastKey() { return inner.lastKey(); }
        @Override public V put(K key, V value) { throw new UnsupportedOperationException(); }
        @Override public V remove(Object key) { throw new UnsupportedOperationException(); }
        @Override public void putAll(Map<? extends K, ? extends V> map) { throw new UnsupportedOperationException(); }
        @Override public void clear() { throw new UnsupportedOperationException(); }
        @Override public boolean equals(Object other) {
            if (other == this) return true;
            // 对方也是自然序的有序表：两边按键序并排走一遍，键值是同一对象时直接判等（与 Map.equals 的结果相同）
            if (other instanceof SortedMap<?, ?> sorted && sorted.comparator() == null && inner.comparator() == null) {
                if (sorted.size() != inner.size()) return false;
                Iterator<Map.Entry<K, V>> mine = inner.entrySet().iterator();
                Iterator<? extends Map.Entry<?, ?>> theirs = sorted.entrySet().iterator();
                while (mine.hasNext()) {
                    if (!theirs.hasNext()) return false;
                    Map.Entry<K, V> a = mine.next();
                    Map.Entry<?, ?> b = theirs.next();
                    if (a.getKey() != b.getKey() && !a.getKey().equals(b.getKey())) return false;
                    if (a.getValue() != b.getValue() && (a.getValue() == null || !a.getValue().equals(b.getValue()))) return false;
                }
                return !theirs.hasNext();
            }
            return inner.equals(other);
        }
        @Override public int hashCode() { return inner.hashCode(); }
        @Override public String toString() { return inner.toString(); }
    }

    static final class FrozenOrderedSet<E> extends AbstractSet<E> {
        private final LinkedHashSet<E> inner;
        private final Set<E> view;

        private FrozenOrderedSet(LinkedHashSet<E> inner) {
            this.inner = inner;
            this.view = Collections.unmodifiableSet(inner);
        }

        @Override public int size() { return inner.size(); }
        @Override public boolean isEmpty() { return inner.isEmpty(); }
        @Override public boolean contains(Object item) { return inner.contains(item); }
        @Override public Iterator<E> iterator() { return view.iterator(); }
        @Override public boolean containsAll(Collection<?> items) {
            if (items == this) return true;
            return inner.containsAll(items);
        }
        @Override public boolean add(E item) { throw new UnsupportedOperationException(); }
        @Override public boolean remove(Object item) { throw new UnsupportedOperationException(); }
        @Override public boolean addAll(Collection<? extends E> items) { throw new UnsupportedOperationException(); }
        @Override public boolean removeAll(Collection<?> items) { throw new UnsupportedOperationException(); }
        @Override public boolean retainAll(Collection<?> items) { throw new UnsupportedOperationException(); }
        @Override public void clear() { throw new UnsupportedOperationException(); }
        @Override public boolean equals(Object other) { return other == this || inner.equals(other); }
        @Override public int hashCode() { return inner.hashCode(); }
        @Override public String toString() { return inner.toString(); }
    }
}
