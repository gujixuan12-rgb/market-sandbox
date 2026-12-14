package edu.cufe.auction.world;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** 镇内循环的财富效应：持股折成现金增减、全镇心气、以及没有成交时不起作用。 */
class TownLoopWealthTest {
    private static final String A = HouseholdMarketOpening.accountId(1), B = HouseholdMarketOpening.accountId(2), FOUNDER = "FOUNDER";

    private static OpeningRegistry registry() {
        var parties = List.of(new OpeningRegistry.Party("org-x", OpeningRegistry.PartyKind.ORGANIZATION, "甲公司"),
                new OpeningRegistry.Party("org-y", OpeningRegistry.PartyKind.ORGANIZATION, "乙公司"));
        var securities = List.of(new OpeningRegistry.Security("X1", "org-x", 10_000, new BigDecimal("10.00")),
                new OpeningRegistry.Security("Y1", "org-y", 10_000, new BigDecimal("10.00")));
        var allocations = List.of(
                new OpeningRegistry.ShareAllocation(A, "X1", 1_000, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT),
                new OpeningRegistry.ShareAllocation(B, "X1", 2_000, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT),
                new OpeningRegistry.ShareAllocation(FOUNDER, "X1", 7_000, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT),
                new OpeningRegistry.ShareAllocation(A, "Y1", 500, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT),
                new OpeningRegistry.ShareAllocation(FOUNDER, "Y1", 9_500, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT));
        return new OpeningRegistry(parties, List.of(), securities, allocations);
    }

    private static SecuritiesLedger.Lot lot(String id, String account, String symbol, long quantity) {
        return new SecuritiesLedger.Lot(id, account, symbol, quantity, 0, 0, 0, new BigDecimal("10.0000"), OpeningRegistry.ShareClass.FLOAT);
    }

    private static List<SecuritiesLedger.Lot> openingLots() {
        return List.of(lot("1", A, "X1", 1_000), lot("2", B, "X1", 2_000), lot("3", FOUNDER, "X1", 7_000),
                lot("4", A, "Y1", 500), lot("5", FOUNDER, "Y1", 9_500));
    }

    private static Map<String, BigDecimal> prices(String x, String y) {
        return Map.of("X1", new BigDecimal(x), "Y1", new BigDecimal(y));
    }

    @Test void nothingMovesBeforeAnyTrade() {
        var wealth = TownLoop.wealth(registry(), openingLots(), prices("10.00", "10.00"));
        assertEquals(0.0, wealth.shiftOf(1), 1e-9);
        assertEquals(0.0, wealth.shiftOf(2), 1e-9);
        assertEquals(1.0, wealth.mood(), 1e-12);
        BigDecimal cash = new BigDecimal("12345.67");
        // 没有成交时，带股市的算法和只看现金的算法给出同一个数（一位都不差），旧运行的账单才不会变。
        assertEquals(TownLife.spendingFactor(cash, 1), TownLife.spendingFactor(cash, wealth.shiftOf(1), wealth.mood(), 1));
        assertEquals(1.0, TownLoop.Wealth.NONE.mood());
        assertEquals(0.0, TownLoop.Wealth.NONE.shiftOf(7));
    }

    @Test void paperGainCountsSixTenthsAndMoodFollowsTheWholeMarket() {
        // X1 涨两成：甲户 1000 股账面多 2000，算六成 1200；乙户 2000 股算 2400。全市场市值涨一成，心气 +5%。
        var wealth = TownLoop.wealth(registry(), openingLots(), prices("12.00", "10.00"));
        assertEquals(1_200.0, wealth.shiftOf(1), 1e-6);
        assertEquals(2_400.0, wealth.shiftOf(2), 1e-6);
        assertEquals(1.05, wealth.mood(), 1e-9);
        // 跌的时候对称。
        var down = TownLoop.wealth(registry(), openingLots(), prices("8.00", "10.00"));
        assertEquals(-1_200.0, down.shiftOf(1), 1e-6);
        assertEquals(0.95, down.mood(), 1e-9);
    }

    @Test void buyingSharesIsNotBecomingPoorer() {
        // 甲户按参考价从发起人手里多买了 500 股 X1：现金少了 5000，持股按参考价多了 5000，两者相抵。
        var lots = List.of(lot("1", A, "X1", 1_000), lot("6", A, "X1", 500), lot("2", B, "X1", 2_000), lot("3", FOUNDER, "X1", 6_500),
                lot("4", A, "Y1", 500), lot("5", FOUNDER, "Y1", 9_500));
        var wealth = TownLoop.wealth(registry(), lots, prices("10.00", "10.00"));
        assertEquals(5_000.0, wealth.shiftOf(1), 1e-6);
        assertEquals(0.0, wealth.shiftOf(2), 1e-9);
        // 全卖掉 Y1 的那 500 股：钱已经在账上，持股这边记 -5000，不重复算。
        var sold = List.of(lot("1", A, "X1", 1_000), lot("2", B, "X1", 2_000), lot("3", FOUNDER, "X1", 7_000), lot("5", FOUNDER, "Y1", 10_000));
        assertEquals(-5_000.0, TownLoop.wealth(registry(), sold, prices("10.00", "10.00")).shiftOf(1), 1e-6);
    }

    @Test void moodAndSpendingAreClamped() {
        assertEquals(1.15, TownLife.moodFactor(2.0), 1e-12);
        assertEquals(0.85, TownLife.moodFactor(0.2), 1e-12);
        assertEquals(1.0, TownLife.moodFactor(1.0), 1e-12);
        BigDecimal cash = new BigDecimal("1000.00");
        // 个人这一段仍限在 0.6 到 1.6 之间，再乘心气。
        assertEquals(1.6 * 1.15, TownLife.spendingFactor(cash, 10_000_000.0, 1.15, 1), 1e-9);
        assertEquals(0.6 * 0.85, TownLife.spendingFactor(cash, -10_000_000.0, 0.85, 1), 1e-9);
    }

    @Test void symbolsWithoutAPriceAreLeftOut() {
        // 停用的股票不放进价格表：它的持股不算进任何一户，也不进心气。
        var wealth = TownLoop.wealth(registry(), openingLots(), Map.of("X1", new BigDecimal("12.00")));
        assertEquals(1_200.0, wealth.shiftOf(1), 1e-6);
        assertEquals(1.1, wealth.mood(), 1e-9);
    }
}
