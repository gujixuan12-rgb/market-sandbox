package edu.cufe.auction.world;

// 步骤E新增
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import edu.cufe.auction.model.OrderType;
import edu.cufe.auction.model.Side;
import edu.cufe.auction.world.composed.ComposedIndustryScenario;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import static org.junit.jupiter.api.Assertions.*;

/** 步骤 E：新开局 1 股为申报单位、页面措辞、居民提前还房贷（走本人决定入口）。不调模型。 */
class TownLotPrepayTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L, HOUR = 3_600_000L;
    static final ObjectMapper JSON = new ObjectMapper();

    @Test void 新开局一股为单位_旧开局仍是一百股() {
        assertEquals(1, RunManifest.mainBoardLot(RunManifest.TOWN_LOOP_LISTING_V8_RUN_ID));
        assertEquals(100, RunManifest.mainBoardLot(RunManifest.TOWN_LOOP_LISTING_RUN_ID));
        var lot = new SecuritiesLedger.Lot("opening", "resident-test", "AGED", 250, 0, 0, 1, new BigDecimal("10.00"), OpeningRegistry.ShareClass.FLOAT);
        var stock = new SecuritiesLedger.State(List.of(lot), List.of(), Set.of(), Map.of());
        for (long q : List.of(1L, 7L, 20L, 249L)) {
            assertNull(MainBoardOrders.check(null, stock, null, null, null, null, "resident-test", "AGED", Side.SELL, q, 0, 1).rejection());
            assertNull(MainBoardOrders.check(null, stock, null, null, null, null, "resident-test", "AGED", Side.BUY, q, 0, 1).rejection());
            assertEquals(MainBoardOrders.LOT, MainBoardOrders.check(null, stock, null, null, null, null, "resident-test", "AGED", Side.BUY, q, 0).rejection());
        }
    }

    static String decide(WorldRuntime w, String actor, String id, String tool, ObjectNode args) throws Exception {
        w.beginDecisionSession("session-" + id);
        var route = new DecisionModel.Route("trading", "key-1", "deepseek-flash", 1L, 40, 1_000_000, 2_048, 1);
        w.openDecisions("open-" + id, List.of(new DecisionRun.Request(actor, id, "wake", route)));
        var sent = w.dispatchLiveDecision("dispatch-" + id, id).call();
        assertNotNull(sent, id);
        assertTrue(sent.allowedTools().contains(tool), id + " " + sent.allowedTools());
        var body = JSON.createObjectNode().put("tool", tool);
        body.set("args", args);
        body.putObject("decision").put("objective", "person:" + actor).put("basis", "受控验证：本人用闲钱提前还一部分房贷")
                .put("reviewAfterMillis", 60_000);
        assertEquals("QUEUED", w.offerDecisionCallback(new DecisionModel.Reply(sent.runId(), sent.actionId(), sent.attemptId(),
                sent.attemptNo(), sent.recoveryGeneration(), body.toString(), DecisionModel.Usage.unknownCost(1, 50, 16), "fixture:mortgage")));
        assertEquals(1, w.drainDecisionCallbacks());
        var ref = w.snapshot().decisions().orElseThrow().actionRef(sent.actionId());
        if (ref == null) return null;
        w.advanceTo(ref.dueMillis());
        return w.taskCommitResult(ref.taskId());
    }

    static BigDecimal principal(WorldRuntime w, TownMortgages.Plan p) {
        return w.bankOf().orElseThrow().decode(w.snapshot().accounts()).state().loan("north", p.person()).tranche(p.trancheId()).onbook();
    }

    @Test void 开市后一股也能买卖_居民用决定提前还房贷_超额被拒_重开一致() throws Exception {
        Path file = dir.resolve("v8.journal");
        WorldRuntime.Snapshot end;
        var p = TownMortgages.plans().stream().filter(x -> x.person().startsWith("household-")).findFirst().orElseThrow();
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) {
            // 页面：一股为单位、没有按十万股写的说法、房贷一栏带提前还款说明
            var page = w.autonomyRoleObservation(p.person());
            String text = page.toString();
            assertEquals(MainBoardOrders.GUIDE_ONE_SHARE, page.at("/engineering/mainBoardOrderQuantity").asText(), text.substring(0, Math.min(200, text.length())));
            assertFalse(text.contains("一两百股"));
            assertFalse(text.contains("100股整数倍"));
            assertTrue(page.at("/engineering/householdLife/mortgage/prepay").asText().contains(TownMortgages.TOOL), text);

            // 开市当天 10 点：7 股买、3 股卖都被受理（旧开局会以 MAIN_BOARD_LOT_SIZE 拒绝）
            long at = 35 * DAY + 10 * HOUR;
            w.scheduleOrder("buy7", "buy7", at, HouseholdMarketOpening.personId(11), HouseholdMarketOpening.accountId(11), "HY1", Side.BUY, OrderType.LIMIT, new BigDecimal("10.00"), 7);
            w.scheduleOrder("sell3", "sell3", at + 1000, HouseholdMarketOpening.personId(12), HouseholdMarketOpening.accountId(12), "HY1", Side.SELL, OrderType.LIMIT, new BigDecimal("10.00"), 3);
            w.advanceTo(at + 2000);
            var exchange = w.snapshot().exchange().orElseThrow();
            assertTrue(exchange.report("buy7").accepted(), exchange.report("buy7").toString());
            assertTrue(exchange.report("sell3").accepted(), exchange.report("sell3").toString());
            assertEquals(3L, exchange.trades().stream().mapToLong(WorldExchange.Trade::quantity).sum());

            // 提前还款 300 元：先冲利息，其余还本，现金少 300
            BigDecimal cash0 = w.snapshot().accounts().get(p.cashAccount()).cash(), principal0 = principal(w, p);
            assertEquals("MORTGAGE_PREPAID", decide(w, p.person(), "prepay-ok", TownMortgages.TOOL, JSON.createObjectNode().put("amount", "300.00")));
            assertEquals(0, cash0.subtract(new BigDecimal("300.00")).compareTo(w.snapshot().accounts().get(p.cashAccount()).cash()));
            BigDecimal drop = principal0.subtract(principal(w, p));
            assertTrue(drop.signum() > 0 && drop.compareTo(new BigDecimal("300.00")) <= 0, "还本 " + drop);
            assertEquals(0, w.bankOf().orElseThrow().decode(w.snapshot().accounts()).state().depositOf("north", p.person()).signum());
            assertEquals(List.of(), edu.cufe.auction.world.bank.BankInvariants.check(
                    w.bankOf().orElseThrow().decode(w.snapshot().accounts()).state(), w.snapshot().accounts()));

            // 超过可用现金、超过剩余本金：拒绝，钱和贷款都不动
            BigDecimal cash1 = w.snapshot().accounts().get(p.cashAccount()).cash(), principal1 = principal(w, p);
            String tooMuch = cash1.add(BigDecimal.ONE).toPlainString();
            assertEquals("REJECTED:MORTGAGE_PREPAY_EXCEEDS_CASH", decide(w, p.person(), "prepay-cash", TownMortgages.TOOL, JSON.createObjectNode().put("amount", tooMuch)));
            if (cash1.compareTo(principal1) > 0)
                assertEquals("REJECTED:MORTGAGE_PREPAY_EXCEEDS_PRINCIPAL", decide(w, p.person(), "prepay-principal", TownMortgages.TOOL,
                        JSON.createObjectNode().put("amount", principal1.add(BigDecimal.ONE).toPlainString())));
            assertEquals(0, cash1.compareTo(w.snapshot().accounts().get(p.cashAccount()).cash()));
            assertEquals(0, principal1.compareTo(principal(w, p)));
            // 金额写错：本人决定被拒，不排任务
            assertNull(decide(w, p.person(), "prepay-bad", TownMortgages.TOOL, JSON.createObjectNode().put("amount", "1.234")));
            // 没有房贷的户看不到这个工具
            int none = 1; while (TownMortgages.has(none) || HouseholdLife.investor(true, none)) none++;
            var other = HouseholdMarketOpening.personId(Math.max(none, 4));
            if (TownMortgages.plan(other) == null) {
                w.beginDecisionSession("session-none");
                var route = new DecisionModel.Route("trading", "key-1", "deepseek-flash", 1L, 40, 1_000_000, 2_048, 1);
                w.openDecisions("open-none", List.of(new DecisionRun.Request(other, "none", "wake", route)));
                var sent = w.dispatchLiveDecision("dispatch-none", "none").call();
                if (sent != null) assertFalse(sent.allowedTools().contains(TownMortgages.TOOL));
            }
            end = w.snapshot();
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) { assertEquals(end, w.snapshot()); }
    }

    @Test void 旧开局页面仍按一百股和开局参考价说() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v7.journal"), true, true)) {
            var page = w.autonomyRoleObservation(HouseholdMarketOpening.personId(15));
            assertEquals(MainBoardOrders.GUIDE, page.at("/engineering/mainBoardOrderQuantity").asText());
            assertTrue(page.at("/engineering/householdLife/mortgage").isMissingNode());
        }
        assertEquals("单笔几股到几十股（每家公司合股后共 5000 股）；", TownListing.reworded("单笔一两百股到几百股；"));
    }
}
