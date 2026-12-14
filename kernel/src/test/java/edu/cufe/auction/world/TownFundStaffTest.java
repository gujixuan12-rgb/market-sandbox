package edu.cufe.auction.world;

// 步骤E新增
import edu.cufe.auction.model.OrderType;
import edu.cufe.auction.model.Side;
import edu.cufe.auction.world.composed.ComposedIndustryScenario;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

/** 步骤 E 新开局：基金从业人员个人账户只能卖出原有持股、不能买入。不调模型。 */
class TownFundStaffTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L, HOUR = 3_600_000L, AT = 35 * DAY + 10 * HOUR;
    static final BigDecimal PRICE = new BigDecimal("10.00");
    static final com.fasterxml.jackson.databind.ObjectMapper JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    static List<String> tools(WorldRuntime w, String person, String id) throws Exception {
        w.beginDecisionSession("session-" + id);
        var route = new DecisionModel.Route("trading", "key-1", "deepseek-flash", 1L, 40, 1_000_000, 2_048, 1);
        w.openDecisions("open-" + id, List.of(new DecisionRun.Request(person, id, "wake", route)));
        var sent = w.dispatchLiveDecision("dispatch-" + id, id).call();
        assertNotNull(sent, id);
        // 回一个“等待”把这次决定结掉，好开下一次
        var body = JSON.createObjectNode().put("tool", "role.wait");
        body.putObject("args");
        body.putObject("decision").put("objective", "person:" + person).put("basis", "受控验证：只看工具清单").put("reviewAfterMillis", 60_000);
        assertEquals("QUEUED", w.offerDecisionCallback(new DecisionModel.Reply(sent.runId(), sent.actionId(), sent.attemptId(),
                sent.attemptNo(), sent.recoveryGeneration(), body.toString(), DecisionModel.Usage.unknownCost(1, 50, 16), "fixture:fund-staff")));
        w.drainDecisionCallbacks();
        return sent.allowedTools();
    }

    @Test void 新开局基金四岗个人只能卖不能买_基金账户和普通居民照常_重开一致() throws Exception {
        Path file = dir.resolve("v8.journal");
        WorldRuntime.Snapshot end;
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) {
            var access = w.snapshot().roles().orElseThrow().access();
            List<String> staff = List.of("alice", "bob", "carol", "dave");
            for (String p : staff) assertTrue(FundStaffTrading.isFundStaff(access, p, AT), p);
            assertFalse(FundStaffTrading.isFundStaff(access, HouseholdMarketOpening.personId(11), AT));
            w.advanceTo(AT - 10 * 60_000L);
            // 工具清单：四岗仍可挂个人单（只能卖），不再能另开个人证券账户
            var aliceTools = tools(w, "alice", "t-alice");
            assertTrue(aliceTools.contains(PersonalMarket.SUBMIT), aliceTools.toString());
            assertFalse(aliceTools.contains("personal.account.open"));
            assertTrue(tools(w, HouseholdMarketOpening.personId(11), "t-11").contains(PersonalMarket.SUBMIT));
            assertEquals(FundStaffTrading.RULE, w.autonomyRoleObservation("alice").at("/engineering/fundStaffTradingRule").asText());
            assertTrue(w.autonomyRoleObservation(HouseholdMarketOpening.personId(11)).at("/engineering/fundStaffTradingRule").isMissingNode());
            // 委托：四岗个人账户被拒（原因码），普通居民和基金账户照常受理
            int n = HouseholdMarketOpening.indexOf("alice", 100);
            String fundOwner = w.snapshot().accounts().get("ACC-FUND").ownerId();
            long held = w.snapshot().securities().orElseThrow().lots().stream()
                    .filter(l -> l.accountId().equals(HouseholdMarketOpening.accountId(n))).mapToLong(SecuritiesLedger.Lot::remaining).sum();
            assertTrue(held > 0, "alice 原有个人持股");
            String symbol = w.snapshot().securities().orElseThrow().lots().stream()
                    .filter(l -> l.accountId().equals(HouseholdMarketOpening.accountId(n)) && l.remaining() > 0).findFirst().orElseThrow().symbol();
            // alice 个人买入被拒；个人卖出原有持股照常受理并和 11 户的买单成交；基金账户买入照常
            w.scheduleOrder("alice-buy", "alice-buy", AT, "alice", HouseholdMarketOpening.accountId(n), "HY1", Side.BUY, OrderType.LIMIT, PRICE, 1);
            w.scheduleOrder("alice-sell", "alice-sell", AT + 500, "alice", HouseholdMarketOpening.accountId(n), symbol, Side.SELL, OrderType.LIMIT, PRICE, 2);
            w.scheduleOrder("h11-buy", "h11-buy", AT + 1000, HouseholdMarketOpening.personId(11), HouseholdMarketOpening.accountId(11), symbol, Side.BUY, OrderType.LIMIT, PRICE, 2);
            w.scheduleOrder("fund-buy", "fund-buy", AT + 2000, fundOwner, "ACC-FUND", "HY1", Side.BUY, OrderType.LIMIT, PRICE, 2);
            w.advanceTo(AT + 3000);
            var ex = w.snapshot().exchange().orElseThrow();
            assertFalse(ex.report("alice-buy").accepted());
            assertEquals(FundStaffTrading.REASON, ex.report("alice-buy").reason());
            assertTrue(ex.report("alice-sell").accepted(), ex.report("alice-sell").toString());
            assertTrue(ex.report("h11-buy").accepted(), ex.report("h11-buy").toString());
            assertTrue(ex.report("fund-buy").accepted(), ex.report("fund-buy").toString());
            assertTrue(ex.trades().stream().anyMatch(t -> t.symbol().equals(symbol) && t.quantity() == 2), ex.trades().toString());
            // alice 的个人持股只因卖出而减少
            assertEquals(held - 2, w.snapshot().securities().orElseThrow().lots().stream()
                    .filter(l -> l.accountId().equals(HouseholdMarketOpening.accountId(n))).mapToLong(SecuritiesLedger.Lot::remaining).sum());
            end = w.snapshot();
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) { assertEquals(end, w.snapshot()); }
    }

    @Test void 旧开局基金四岗个人下单不受影响() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v7.journal"), true, true)) {
            int n = HouseholdMarketOpening.indexOf("alice", 100);
            w.scheduleOrder("alice-buy", "alice-buy", AT, "alice", HouseholdMarketOpening.accountId(n), "HY1", Side.BUY, OrderType.LIMIT, PRICE, 100);
            w.advanceTo(AT + 1000);
            var report = w.snapshot().exchange().orElseThrow().report("alice-buy");
            assertNotEquals(FundStaffTrading.REASON, report.reason());
            assertTrue(report.accepted(), report.toString());
            assertTrue(w.autonomyRoleObservation("alice").at("/engineering/fundStaffTradingRule").isMissingNode());
        }
    }
}
