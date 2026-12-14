package edu.cufe.auction.world.composed;

// 步骤E新增
import edu.cufe.auction.world.*;
import edu.cufe.auction.world.bank.BankMetrics;
import edu.cufe.auction.world.bank.BankState;
import edu.cufe.auction.world.bank.CashFreeze;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import static org.junit.jupiter.api.Assertions.*;

/** 步骤 E（e7）：每户房贷单独成桶、银行闸门开局和 60 天都正常、正常还款的房贷不能计提。不调模型。 */
class TownMortgageRiskTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L;

    static BankMetrics.Gate gate(WorldRuntime w) {
        var d = w.bankOf().orElseThrow().decode(w.snapshot().accounts());
        return BankMetrics.gate(d.state(), w.snapshot().accounts(), d.config(), "north");
    }

    @Test void 每户单独成桶_开局和六十天银行闸门都正常() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("risk.journal"), true, true, true)) {
            var d = w.bankOf().orElseThrow().decode(w.snapshot().accounts());
            var profile = d.config().profile();
            for (var p : TownMortgages.plans()) {
                var bucket = profile.buckets().get(p.person());
                assertEquals(TownMortgages.loanGl(p.person()), bucket.loanGl());
                assertEquals(TownMortgages.llpGl(p.person()), bucket.llpGl());
                assertEquals(0, p.principal().compareTo(d.state().gl("north", TownMortgages.loanGl(p.person()))));
            }
            var g = gate(w);
            assertEquals("NORMAL", g.status(), g.actions() + " " + g.metrics());
            BigDecimal largest = TownMortgages.plans().stream().map(TownMortgages.Plan::principal).max(BigDecimal::compareTo).orElseThrow();
            assertEquals(0, largest.compareTo(g.metrics().get("SINGLE").num()));
            assertTrue(g.metrics().get("SINGLE").value().compareTo(new BigDecimal("2")) < 0);
            assertTrue(g.metrics().get("GROUP").value().compareTo(new BigDecimal("2")) < 0);
            assertEquals("NA_NO_LOANS", g.metrics().get("IMPAIR_COVER").state());
            w.advanceTo(60 * DAY + 3);
            // 第 60 天：房贷不会让单一客户、集团越限；拨备覆盖率的分母只有那笔第 30 天到期没还的历史公司贷款（澄曜光联 200 元，开局就有），
            // 经理给它计提 1% 以上拨备之前 IMPAIR_COVER_LOW 是真实的提醒。
            var g60 = gate(w);
            assertFalse(g60.actions().contains("SINGLE_NAME_LIMIT"), g60.actions().toString());
            assertFalse(g60.actions().contains("GROUP_LIMIT"), g60.actions().toString());
            assertEquals(0, new BigDecimal("200.00").compareTo(g60.metrics().get("IMPAIR_COVER").den()), g60.metrics().toString());
            assertTrue(g60.actions().stream().allMatch("IMPAIR_COVER_LOW"::equals), g60.actions().toString());
        }
    }

    @Test void 正常还款的房贷不能计提_欠了月供的可以() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("loss.journal"), true, true, true)) {
            var decoded = w.bankOf().orElseThrow().decode(w.snapshot().accounts());
            BankState bank = decoded.state();
            var p = TownMortgages.plans().get(0);
            assertEquals(TownMortgages.PERFORMING, TownMortgages.lossRejection(p.trancheId(), p.person(), bank));
            assertNull(TownMortgages.lossRejection("working-capital", "mfg-tech", bank), "不是房贷的合同不受影响");
            // 把这户现金挪走，错过一期 → 有欠款，不再算正常还款
            Map<String, CashLedger.CashAccount> accounts = new TreeMap<>(w.snapshot().accounts());
            var own = accounts.get(p.cashAccount()); var market = accounts.get("RESIDENT-SERVICES");
            accounts.put(p.cashAccount(), new CashLedger.CashAccount(own.ownerId(), new BigDecimal("1.00"), own.source()));
            accounts.put("RESIDENT-SERVICES", new CashLedger.CashAccount(market.ownerId(), market.cash().add(own.cash()).subtract(BigDecimal.ONE), market.source()));
            long day = p.firstDueDay();
            var s = TownMortgages.settle(day, day * DAY + 2, 1000, bank.runId(), bank, decoded.config(), accounts, CashFreeze.none());
            assertNull(TownMortgages.lossRejection(p.trancheId(), p.person(), s.bank()));
            var view = new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();
            TownMortgages.describeBank(view, s.bank(), day * DAY + 2);
            assertTrue(view.at("/householdMortgages/procedure").asText().contains(TownMortgages.PERFORMING));
        }
    }

    @Test void 第一期权益不为正时按最低价上市并在依据里大声标出() throws Exception {
        OpeningRegistry registry;
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("v8.journal"), true, true, true)) { registry = w.openingRegistry().orElseThrow(); }
        var doc = new InformationModel.Document(TownListing.statementDocId("north"), "north-manager", InformationModel.Audience.publicAudience(),
                List.of(new InformationModel.DocumentVersion(1, "周期披露 north 第1期", "A=10.00 L=20.00 E=-10.00 balanced=true", "发行人 north", 31 * DAY, 1000L, List.of())));
        var refs = TownListing.references(registry, List.of(doc), 35 * DAY, RunManifest.TOWN_DORMANT_SYMBOLS);
        assertEquals(new BigDecimal("0.01"), refs.get("BNK1").price());
        assertTrue(refs.get("BNK1").note().startsWith("！！"), refs.get("BNK1").note());
    }
}
