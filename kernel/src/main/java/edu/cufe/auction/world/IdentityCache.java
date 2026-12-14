package edu.cufe.auction.world;

import java.lang.ref.ReferenceQueue;
import java.lang.ref.WeakReference;
import java.util.HashMap;

/** 按对象身份（不是内容）记东西的弱引用缓存：对象没人用了，记录自动消失。用于“同一个不可变对象不必重复计算”。 */
final class IdentityCache<V> {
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

    private final HashMap<Key, V> entries = new HashMap<>();
    private final ReferenceQueue<Object> queue = new ReferenceQueue<>();

    synchronized V get(Object key) {
        return entries.get(new Key(key, null));
    }

    synchronized void put(Object key, V value) {
        Object dead;
        while ((dead = queue.poll()) != null) entries.remove(dead);
        entries.put(new Key(key, queue), value);
    }
}
