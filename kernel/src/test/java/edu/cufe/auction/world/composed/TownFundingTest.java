package edu.cufe.auction.world.composed;

// 步骤E新增
import edu.cufe.auction.world.*;
import edu.cufe.auction.world.bank.BankContext;
import edu.cufe.auction.world.bank.BankInvariants;
import edu.cufe.auction.world.bank.BankState;
import edu.cufe.auction.world.bank.CashFreeze;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import static org.junit.jupiter.api.Assertions.*;

/** 步骤 E 选项 C：历史融资（SUBT2，债权人镇集市）付息、随房贷本金同步还本。不调模型。 */
class TownFundingTest {
    @TempDir Path dir;
    static final long DAY = 86_400_000L;

    static BankState bank(WorldRuntime w) { return w.bankOf().orElseThrow().decode(w.snapshot().accounts()).state(); }
    static BigDecimal total(Map<String, CashLedger.CashAccount> a) { return a.values().stream().map(CashLedger.CashAccount::cash).reduce(BigDecimal.ZERO, BigDecimal::add); }
    static BigDecimal amountOf(BankState b, String id) {
        var r = b.command(id);
        assertNotNull(r, id); assertTrue(r.accepted(), r.receipt());
        for (String line : r.body().split("\n")) if (line.startsWith("amount=")) return new BigDecimal(line.substring(7));
        throw new AssertionError(id);
    }

    @Test void 一个月里镇集市收到历史融资利息和同额本金_重开一致() throws Exception {
        Path file = dir.resolve("funding.journal");
        WorldRuntime.Snapshot end;
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) {
            var b0 = bank(w);
            BigDecimal principal0 = TownMortgages.loanTotal(b0), cash0 = total(w.snapshot().accounts());
            assertEquals(0, principal0.compareTo(TownMortgages.fundingBalance(b0)));
            assertEquals(0, new BigDecimal("200000.00").compareTo(b0.bookEquity("north")));
            assertEquals(List.of(), BankInvariants.check(b0, w.snapshot().accounts()));

            // 第 29 天日结后、第 30 天日结前后对比：第 30 天付一个月的利息，加上当天收回的本金
            w.advanceTo(30 * DAY + 1);
            var before = w.snapshot(); var b1 = bank(w);
            // 到这一刻为止：历史融资余额始终等于房贷余额（还的本金一分不差还给了镇集市）
            assertEquals(0, TownMortgages.loanTotal(b1).compareTo(TownMortgages.fundingBalance(b1)));
            w.advanceTo(30 * DAY + 3);
            var after = w.snapshot(); var b2 = bank(w);
            BigDecimal interest = amountOf(b2, TownMortgages.FUNDING_PREFIX + "30:interest");
            BigDecimal expected = TownMortgages.fundingBalance(b2).multiply(new BigDecimal("0.035")).multiply(BigDecimal.valueOf(30))
                    .divide(BigDecimal.valueOf(365), 2, RoundingMode.HALF_UP);
            assertEquals(0, expected.compareTo(interest), "利息 " + interest);
            BigDecimal repaid = TownMortgages.loanTotal(b1).subtract(TownMortgages.loanTotal(b2));
            if (repaid.signum() > 0) assertEquals(0, repaid.compareTo(amountOf(b2, TownMortgages.FUNDING_PREFIX + "30:repay")));
            assertEquals(0, TownMortgages.loanTotal(b2).compareTo(TownMortgages.fundingBalance(b2)));
            // 银行付出去的利息记利息支出；准备金少了利息、多了当天收的利息与本金又付出本金
            assertTrue(b2.gl("north", "INT.EXP").compareTo(b1.gl("north", "INT.EXP").add(interest)) == 0);
            assertEquals(List.of(), BankInvariants.check(b2, after.accounts()));
            assertEquals(0, cash0.compareTo(total(after.accounts())));
            // 一个月下来：镇集市收回的本金 = 房贷本金减少；银行准备金只多了利差（房贷利息 − 融资利息）
            BigDecimal principalDown = principal0.subtract(TownMortgages.loanTotal(b2));
            assertEquals(0, principalDown.compareTo(principal0.subtract(TownMortgages.fundingBalance(b2))));
            // （第一个月各户第一期只付了 1–30 天的利息，而融资利息是整 30 天，所以第一个月利差可能为负）
            BigDecimal rsvUp = after.accounts().get("RSV-NORTH").cash().subtract(new BigDecimal("200000.00"));
            // 收到的利息 = 利息收入 − 还没收到的应计利息
            assertEquals(0, b2.gl("north", "INT.INC").negate().subtract(b2.gl("north", "INT.RECV")).subtract(interest).compareTo(rsvUp), "准备金只变了利差：" + rsvUp);
            // 银行经理页面
            var view = new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode();
            TownMortgages.describeBank(view, b2, 30 * DAY + 3);
            var f = view.path("householdMortgages").path("historicFunding");
            assertEquals(TownMortgages.fundingBalance(b2).toPlainString(), f.path("balance").asText());
            assertEquals(0, interest.compareTo(new BigDecimal(f.path("interestPaidThisCycle").asText())));
            end = after;
        }
        try (var w = ComposedIndustryScenario.openTownMarket(file, true, true, true)) { assertEquals(end, w.snapshot()); }
    }

    @Test void 提前还的本金同一帧还给镇集市_核销的不冲减() throws Exception {
        try (var w = ComposedIndustryScenario.openTownMarket(dir.resolve("prepay.journal"), true, true, true)) {
            var decoded = w.bankOf().orElseThrow().decode(w.snapshot().accounts());
            var config = decoded.config(); BankState bank = decoded.state();
            var p = TownMortgages.plans().get(0);
            Map<String, CashLedger.CashAccount> accounts = new TreeMap<>(w.snapshot().accounts());
            long at = 2 * DAY + 10;
            var ctx = new BankContext(bank.runId(), config.fingerprint(), 5000, at);
            BigDecimal market0 = accounts.get("RESIDENT-SERVICES").cash(), funding0 = TownMortgages.fundingBalance(bank);
            BigDecimal onbook0 = bank.loan("north", p.person()).tranche(p.trancheId()).onbook();
            var done = TownMortgages.prepay(bank, accounts, config, ctx, CashFreeze.none(), p, "town-mortgage:" + p.person() + ":prepay:t1", new BigDecimal("200.00"), at);
            assertTrue(done.ok(), done.reason());
            BigDecimal principal = onbook0.subtract(done.bank().loan("north", p.person()).tranche(p.trancheId()).onbook());
            assertTrue(principal.signum() > 0);
            assertEquals(0, funding0.subtract(principal).compareTo(TownMortgages.fundingBalance(done.bank())));
            assertEquals(0, market0.add(principal).compareTo(done.accounts().get("RESIDENT-SERVICES").cash()));
            assertEquals(List.of(), BankInvariants.check(done.bank(), done.accounts()));
            assertEquals(0, total(accounts).compareTo(total(done.accounts())));
            // 债权人只能是镇集市：直接给别人付融资利息被银行拒绝
            var body = new java.util.LinkedHashMap<String, String>();
            body.put("bank", "north"); body.put("payee", p.person()); body.put("amount", "1.00");
            var bad = edu.cufe.auction.world.bank.BankModel.apply(done.bank(), done.accounts(), config, ctx,
                    new edu.cufe.auction.world.bank.BankCommand("bad-funding", edu.cufe.auction.world.bank.BankCommand.Kind.HISTORIC_FUNDING_INTEREST, body, "north"));
            assertFalse(bad.accepted());
            assertEquals(done.accounts(), bad.accounts());
        }
    }
}
