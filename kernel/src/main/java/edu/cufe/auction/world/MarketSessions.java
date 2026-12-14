package edu.cufe.auction.world;

import com.fasterxml.jackson.databind.node.ObjectNode;

/** 简化交易周历的冻结规则。第零日为周一，模拟钟以当地日内时间计。 */
public final class MarketSessions {
    /** 使用本实验周历的运行与清单版本。 */
    public static final String RUN_ID = "web-market-sessions-operating-v1", KEY = "exchange-sessions", VERSION = "weekday-hy1-v1";
    static final long MINUTE = 60_000L, DAY = 1_440 * MINUTE;
    static final long OPEN = 570 * MINUTE, BREAK = 690 * MINUTE, AFTERNOON = 780 * MINUTE, CLOSE = 900 * MINUTE;
    static final String SYMBOL = "HY1", END = "SESSION_END", HALT = "SECURITY_HALTED";
    static final long HALT_AT = 630 * MINUTE, RESUME_AT = 660 * MINUTE;
    /** 开盘集合竞价：收单开始的日内时刻、清单键、冻结版本与撮合回报原因。 */
    static final long CALL = 555 * MINUTE;
    public static final String AUCTION_KEY = "opening-auction", AUCTION_VERSION = "call-0915-0930-uniform-price-v1", AUCTION = "OPENING_AUCTION";
    private static final java.util.List<Long> WEEKDAY_BOUNDARIES = java.util.List.of(OPEN,BREAK,AFTERNOON,CLOSE);
    private MarketSessions() { }

    /** 交易所还没有第一次开市时的公开状态和拒单原因。 */
    public static final String UNLISTED = "MARKET_NOT_OPENED";
    /** 集合竞价收单阶段从这一刻起不再受理撤单（09:25），以及对应的拒绝原因。 */
    static final long CALL_LOCK = 565 * MINUTE;
    static final String CALL_NO_CANCEL = "CALL_AUCTION_CANCEL_CLOSED";

    /**
     * 一个开局的时段规则。旧档一律是 {@link #LEGACY}，行为与不带规则的旧函数逐字相同。
     * @param scheduledHalt 是否保留开局日清峦水电 10:30–11:00 的定时停牌
     * @param firstSessionDay 交易所第一次开市的世界日（第零日为周一）
     */
    public record Rules(boolean scheduledHalt, long firstSessionDay) {
        /** 旧档：有定时停牌，开局即开市。 */
        public static final Rules LEGACY = new Rules(true, 0);

        /** @param runId 开局策略标识 @return 该开局冻结的时段规则 */
        public static Rules of(String runId) {
            return RunManifest.usesTownOpening(runId) ? new Rules(false, RunManifest.firstSessionDay(runId)) : LEGACY;
        }

        /** @param now 模拟毫秒 @return 交易所此时是否已经过了第一次开市的那一天零时 */
        public boolean listed(long now) { return now >= firstSessionDay * DAY; }
    }

    /** 带规则的集合竞价收单阶段：交易所第一次开市之前没有收单阶段。 */
    public static boolean callPhase(long now, Rules rules) { return rules.listed(now) && callPhase(now); }

    /** 带规则的时段边界：不设定时停牌的档不在停复牌时点停下；未开市的日子不停在 09:15。 */
    public static long nextBoundary(long now, long limit, boolean auction, Rules rules) {
        if (rules.scheduledHalt() && rules.firstSessionDay() == 0) return nextBoundary(now, limit, auction);
        long clock = now % DAY;
        long distance = DAY - clock;
        if (now / DAY % 7 < 5) {
            for (long boundary : WEEKDAY_BOUNDARIES)
                if (boundary > clock) { distance = boundary - clock; break; }
            if (auction && rules.listed(now) && clock < CALL) distance = Math.min(distance, CALL - clock);
        }
        return distance < limit - now ? now + distance : limit;
    }

    static String rejection(String symbol, long now, Rules rules) {
        return switch (status(symbol, now, false, rules)) {
            case "OPEN" -> null;
            case HALT -> HALT;
            case UNLISTED -> UNLISTED;
            default -> "SESSION_CLOSED";
        };
    }

    /** 带规则的公开交易状态：第一次开市之前一律是 {@link #UNLISTED}。 */
    public static String status(String symbol, long now, boolean permanent, Rules rules) {
        if (permanent) return "PERMANENTLY_CLOSED";
        if (!rules.listed(now)) return UNLISTED;
        String status = status(symbol, now, false);
        return !rules.scheduledHalt() && HALT.equals(status) ? "OPEN" : status;
    }

    static long firstExpiry(WorldExchange.State exchange, Rules rules) {
        if (rules.scheduledHalt()) return firstExpiry(exchange);
        long first = Long.MAX_VALUE;
        for (var order : exchange.orders()) {
            if (!order.live()) continue;
            long dayStart = order.acceptedAtMillis() / DAY * DAY;
            first = Math.min(first, Math.addExact(dayStart, awaitingAuction(exchange, order) ? OPEN : CLOSE));
        }
        return first;
    }

    static String scope(long due, Rules rules) {
        return rules.scheduledHalt() ? scope(due) : due % DAY == OPEN ? AUCTION : END;
    }

    static void describe(ObjectNode root, long now, boolean permanent, boolean auction, Rules rules) {
        describe(root, now, permanent, auction);
        if (rules.scheduledHalt() && rules.firstSessionDay() == 0) return;
        var sessions = (ObjectNode) root.get("exchangeSessions");
        if (!rules.scheduledHalt()) sessions.remove("scheduledHalt");
        boolean listed = rules.listed(now);
        sessions.put("sessionOpen", !permanent && listed && rejection("", now) == null);
        if (sessions.get("callAuction") instanceof ObjectNode call) {
            call.put("active", !permanent && callPhase(now, rules)).put("cancelUntilExclusive", "09:25")
                    .put("treatment", "收单阶段只受理限价委托，委托进入订单簿但不立即成交。09:25 之前可以撤单，09:25 到 09:30 不能撤单。"
                            + "09:30按能成交数量最多的同一个价格一次撮合：买价高者、卖价低者优先，同价先到先得；所有成交都按这一个价格。未成交的委托留在订单簿，进入连续交易。");
        }
        if (rules.firstSessionDay() > 0) sessions.putObject("firstSession").put("day", rules.firstSessionDay()).put("opened", listed)
                .put("treatment", "交易所在第" + rules.firstSessionDay() + "日（周一）第一次开市。在此之前不受理任何买卖委托；公司照常经营、开会和披露。");
    }

    /**
     * @param timeMillis 拟定除息的模拟毫秒
     * @return 该时点是否位于交易日当天第一次开市之前
     */
    public static boolean isPreopenTradingDay(long timeMillis) {
        return timeMillis >= 0 && "PREOPEN".equals(status("", timeMillis, false));
    }

    /** @param now 模拟毫秒 @return 是否处于工作日 09:15–09:30 的集合竞价收单阶段（只有设集合竞价的档才会在此时受理委托） */
    public static boolean callPhase(long now) {
        return now >= 0 && now / DAY % 7 < 5 && now % DAY >= CALL && now % DAY < OPEN;
    }

    /** 该委托是否在集合竞价收单阶段进簿、且它那一天的统一撮合还没有进行（撮合任务的回报记在交易状态里）。 */
    static boolean awaitingAuction(WorldExchange.State exchange, WorldExchange.Order order) {
        if (!callPhase(order.acceptedAtMillis())) return false;
        var report = exchange.reports().get("exchange-expiry:" + (order.acceptedAtMillis() / DAY * DAY + OPEN));
        return report == null || !AUCTION.equals(report.reason());
    }

    /** 设集合竞价的档多一个 09:15 的时段边界，其余与 {@link #nextBoundary(long, long)} 相同。
     * @param now 已确认的世界时点 @param limit 本次推进的上界 @param auction 本档是否设开盘集合竞价
     * @return 不跨过下一次交易时段变化的目标 */
    public static long nextBoundary(long now, long limit, boolean auction) {
        long target = nextBoundary(now, limit);
        long call = now - now % DAY + CALL;
        return auction && now / DAY % 7 < 5 && now < call && call < target ? call : target;
    }

    static String rejection(String symbol, long now) {
        return switch (status(symbol, now, false)) {
            case "OPEN" -> null;
            case HALT -> HALT;
            default -> "SESSION_CLOSED";
        };
    }

    /** @param symbol 选择的证券，空字符串表示全市场 @param now 模拟毫秒 @param permanent 是否已被行政收盘
     * @return 选中证券此时的公开交易状态 */
    public static String status(String symbol, long now, boolean permanent) {
        if (permanent) return "PERMANENTLY_CLOSED";
        if (now / DAY % 7 >= 5) return "WEEKEND";
        long clock = now % DAY;
        if (clock < OPEN) return "PREOPEN";
        if (clock >= CLOSE) return "AFTER_CLOSE";
        if (clock >= BREAK && clock < AFTERNOON) return "LUNCH_BREAK";
        return SYMBOL.equals(symbol) && now >= HALT_AT && now < RESUME_AT ? HALT : "OPEN";
    }

    /** 自动推进时对齐交易日、开闭市与已登记的临时停复牌时点。
     * @param now 已确认的世界时点
     * @param limit 本次推进的上界
     * @return 不跨过下一次交易时段变化的目标
     */
    public static long nextBoundary(long now, long limit) {
        long clock = now % DAY;
        long distance = DAY - clock;
        if (now / DAY % 7 < 5) {
            for (long boundary : WEEKDAY_BOUNDARIES)
                if (boundary > clock) { distance = boundary - clock; break; }
        }
        if (now < HALT_AT) distance = Math.min(distance,HALT_AT-now);
        else if (now < RESUME_AT) distance = Math.min(distance,RESUME_AT-now);
        return distance < limit-now ? now + distance : limit;
    }

    static long firstExpiry(WorldExchange.State exchange) {
        long first = Long.MAX_VALUE;
        for (var order : exchange.orders()) {
            if (!order.live()) continue;
            long dayStart = order.acceptedAtMillis() / DAY * DAY;
            // 集合竞价收单阶段进簿的委托：第一个到期点是当日开市时的统一撮合；撮合过后与普通挂单一样在收市清退。
            if (awaitingAuction(exchange, order)) { first = Math.min(first, Math.addExact(dayStart, OPEN)); continue; }
            long due = Math.addExact(dayStart, CLOSE);
            if (SYMBOL.equals(order.symbol()) && order.acceptedAtMillis() < HALT_AT) due = Math.min(HALT_AT, due);
            first = Math.min(first, due);
        }
        return first;
    }

    static String scope(long due) { return due == HALT_AT ? SYMBOL : due % DAY == OPEN ? AUCTION : END; }

    static void describe(ObjectNode root, long now, boolean permanent, boolean auction) {
        describe(root, now, permanent);
        if (!auction) return;
        var rules = (ObjectNode) root.get("exchangeSessions");
        rules.put("calendar", "EXP 第0日周一。工作日09:15–09:30集合竞价收单，09:30统一撮合出开盘价后连续交易至11:30，13:00–15:00继续交易，右端点闭市。午休保留挂单，每日收市撤销未成交量。");
        rules.putObject("callAuction").put("fromInclusive", "09:15").put("untilExclusive", "09:30").put("active", !permanent && callPhase(now))
                .put("treatment", "收单阶段只受理个人限价委托，委托进入订单簿但不立即成交，可以撤单。09:30按能成交数量最多的同一个价格一次撮合：买价高者、卖价低者优先，同价先到先得；所有成交都按这一个价格。未成交的委托留在订单簿，进入连续交易。");
    }

    static void describe(ObjectNode root, long now, boolean permanent) {
        var rules = root.putObject("exchangeSessions").put("version", VERSION)
                .put("calendar", "EXP 第0日周一，工作日09:30–11:30、13:00–15:00接受申报，右端点闭市。午休保留挂单，每日收市撤销未成交量。")
                .put("nowMillis", now).put("sessionOpen", !permanent && rejection("", now) == null);
        rules.putObject("scheduledHalt").put("symbol", SYMBOL).put("fromInclusive", HALT_AT)
                .put("untilExclusive", RESUME_AT).put("active", now >= HALT_AT && now < RESUME_AT)
                .put("treatment", "暂停开始时撤销该证券剩余挂单。恢复后须重新申报。");
    }
}
