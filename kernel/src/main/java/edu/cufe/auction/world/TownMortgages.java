package edu.cufe.auction.world;

// 步骤E新增
import com.fasterxml.jackson.databind.node.ObjectNode;
import edu.cufe.auction.world.bank.BankActions;
import edu.cufe.auction.world.bank.BankCommand;
import edu.cufe.auction.world.bank.BankConfig;
import edu.cufe.auction.world.bank.BankContext;
import edu.cufe.auction.world.bank.BankModel;
import edu.cufe.auction.world.bank.BankOpening;
import edu.cufe.auction.world.bank.BankState;
import edu.cufe.auction.world.bank.BankingProfile;
import edu.cufe.auction.world.bank.CashFreeze;
import edu.cufe.auction.world.bank.InterestAccrual;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * 步骤 E（房贷）：新小镇开局里，有房贷的自有住房户开局就带着银行的一笔老房贷，每 30 天经银行内核还一期月供。
 *
 * <p>全部数值是实验设定（EXP）。利率年 4.5%，按银行内核的 ACT/365 计息；一期按 30 天算，所以每期的期利率是 4.5% × 30/365。</p>
 */
public final class TownMortgages {
    /** 清单键与冻结版本。 */
    public static final String KEY = "town-household-mortgage", VERSION = "historic-annuity-4p5pct-30d-v1";
    /** 银行、贷款与拨备科目、集团。 */
    public static final String BANK = "north", PREFIX = "town-mortgage:";
    /** e7：拒绝计提正常还款房贷时的原因码。 */
    public static final String PERFORMING = "MORTGAGE_PERFORMING";

    /** @param person 人物 @return 这一户的房贷科目（每户一个借款人桶） */
    public static String loanGl(String person) { return "book-mortgage-" + person; }

    /** @param person 人物 @return 这一户的拨备科目 */
    public static String llpGl(String person) { return "impair-mortgage-" + person; }

    /** @param bank 银行三态 @return 各户房贷科目合计 */
    public static BigDecimal loanTotal(BankState bank) {
        BigDecimal sum = BigDecimal.ZERO.setScale(2);
        for (Plan p : plans()) sum = sum.add(bank.gl(BANK, loanGl(p.person())));
        return sum;
    }

    /** @param person 人物 @param bank 银行三态 @return 这一户有房贷且眼下没有欠着的月供（正常还款） */
    public static boolean performing(String person, BankState bank) {
        return plan(person) != null && status(person, bank).arrears().signum() == 0;
    }

    /**
     * e7：经理对房贷的计提、核销是否要拒绝。
     * @param loanId 合同 @param borrower 借款人 @param bank 银行三态 @return 拒绝原因；不拒绝为 null
     */
    public static String lossRejection(String loanId, String borrower, BankState bank) {
        Plan p = plan(borrower);
        if (p == null || !p.trancheId().equals(loanId)) return null;
        return performing(borrower, bank) ? PERFORMING : null;
    }
    /** 年利率（1e6 = 100%）。 */
    public static final long RATE_U = 45_000L;
    /** 选项 C：历史融资（SUBT2）的债权人（镇集市）、科目、年利率、命令前缀。 */
    public static final String CREDITOR = "resident-services", FUNDING_GL = "SUBT2", FUNDING_PREFIX = "town-funding:",
            FUNDING_INTEREST = "FUNDING_INTEREST", FUNDING_REPAID = "FUNDING_REPAID";
    private static final BigDecimal FUNDING_RATE = new BigDecimal("0.035");
    /** 一期的天数。 */
    public static final int CYCLE_DAYS = 30;
    /** 居民提前还贷的工具与任务种类。 */
    public static final String TOOL = "household.mortgage.prepay", TASK = "TOWN_MORTGAGE_PREPAY_V1";
    /** 工具说明（中文）。 */
    public static final String PROCEDURE = "用自己的现金提前还一部分房贷，args 为 {\"amount\":\"金额\"}（元，最多两位小数）。"
            + "金额不能超过自己现在可用的现金，也不能超过剩余本金。先冲到这一刻为止的利息，其余还本金；以后的月供不变，只是早点还完。"
            + "提前还款不抵已经欠下的月供（欠款仍在下一个扣款日连同月供一起扣）。";

    /** 提前还贷任务参数：本人、决定标识、金额。 */
    public record Prepay(String person, String decisionId, String amount) { }

    /** @param args 决定参数 @return 合法金额（正数、最多两位小数）；不合法为 null */
    public static BigDecimal amountArg(com.fasterxml.jackson.databind.JsonNode args) {
        if (args == null || !args.isObject() || args.size() != 1) return null;
        var node = args.get("amount");
        if (node == null || !(node.isTextual() || node.isNumber())) return null;
        try {
            BigDecimal amount = new BigDecimal(node.isTextual() ? node.textValue().trim() : node.asText());
            if (amount.signum() <= 0 || amount.stripTrailingZeros().scale() > 2) return null;
            return amount.setScale(2, RoundingMode.UNNECESSARY);
        } catch (NumberFormatException | ArithmeticException invalid) { return null; }
    }

    /** @param person 人物 @param bank 银行三态 @return 这个人现在能不能用提前还贷（还有房贷余额） */
    public static boolean prepayOffered(String person, BankState bank) {
        Plan p = plan(person);
        if (p == null || bank == null) return false;
        var loan = bank.loan(BANK, person);
        var tranche = loan == null ? null : loan.tranche(p.trancheId());
        return tranche != null && tranche.onbook().signum() > 0;
    }

    /** 回报里的结果码。 */
    public static final String PAID = "MORTGAGE_PAID", OVERDUE = "MORTGAGE_OVERDUE", PREPAID = "MORTGAGE_PREPAID";
    static final long DAY = 86_400_000L;
    private static final BigDecimal RATE = new BigDecimal("0.045");
    /** 账龄留够：期数排完后再留五年，欠期把还款往后推也不会碰到到期日。 */
    private static final int SLACK_DAYS = 5 * 365;

    private TownMortgages() { }

    /**
     * 一户的房贷。
     * @param n 户号 @param person 人物（也是银行里的客户键） @param cashAccount 现金户 @param monthly 月供
     * @param months 剩余期数 @param principal 开局本金 @param offset 扣款日在 30 天里的位置（0–29）
     */
    public record Plan(int n, String person, String cashAccount, BigDecimal monthly, int months, BigDecimal principal, int offset) {
        /** @return 期次与合同标识 */
        public String trancheId() { return "mortgage-" + person; }
        /** @return 第一期扣款日（世界日） */
        public long firstDueDay() { return offset + 1L; }
        /** @return 最后一期扣款日 */
        public long lastDueDay() { return firstDueDay() + (long) CYCLE_DAYS * (months - 1); }
        /** @param day 世界日 @return 这天是不是扣款日 */
        public boolean dueOn(long day) { return day >= firstDueDay() && (day - firstDueDay()) % CYCLE_DAYS == 0; }
        /** @param day 世界日 @return 当天及以后的下一个扣款日 */
        public long nextDueDay(long day) {
            if (day <= firstDueDay()) return firstDueDay();
            long k = (day - firstDueDay() + CYCLE_DAYS - 1) / CYCLE_DAYS;
            return firstDueDay() + k * CYCLE_DAYS;
        }
        /** @return 合同到期时点（最后一期之后再留五年） */
        public long maturityMs() { return (lastDueDay() + SLACK_DAYS) * DAY; }
    }

    private static List<Plan> plans;

    /** @return 有房贷的各户（按户号），只由开局种子决定 */
    public static synchronized List<Plan> plans() {
        if (plans != null) return plans;
        List<Plan> out = new ArrayList<>();
        BigDecimal r = RATE.multiply(BigDecimal.valueOf(CYCLE_DAYS)).divide(BigDecimal.valueOf(365), MathContext.DECIMAL128);
        for (int n = 1; n <= 100; n++) {
            if (!TownLife.mortgaged(n)) continue;
            BigDecimal monthly = BigDecimal.valueOf(TownLife.dailyHousing(n) * CYCLE_DAYS).setScale(2, RoundingMode.HALF_UP);
            int years = 8 + (int) Math.floor(TownLife.draw("mortgage-years", n) * 18);      // 8–25 年
            int months = years * 12;
            // 现值 = 月供 × (1 − (1+r)^−N) / r
            BigDecimal discount = BigDecimal.ONE.divide(BigDecimal.ONE.add(r).pow(months, MathContext.DECIMAL128), MathContext.DECIMAL128);
            BigDecimal principal = monthly.multiply(BigDecimal.ONE.subtract(discount)).divide(r, 2, RoundingMode.HALF_UP);
            out.add(new Plan(n, HouseholdMarketOpening.personId(n), HouseholdMarketOpening.accountId(n), monthly, months, principal, n % CYCLE_DAYS));
        }
        return plans = List.copyOf(out);
    }

    /** @param person 人物 @return 这个人的房贷；没有为 null */
    public static Plan plan(String person) {
        for (Plan p : plans()) if (p.person().equals(person)) return p;
        return null;
    }

    /** @param n 户号 @return 这一户有没有房贷 */
    public static boolean has(int n) { for (Plan p : plans()) if (p.n() == n) return true; return false; }

    /** @return 有房贷的各户每天的住房开销合计（元）：镇集市日结里从“镇上的开销”里扣掉，因为这笔钱还给了银行 */
    public static double dailyHousingTotal() {
        double sum = 0;
        for (Plan p : plans()) sum += TownLife.dailyHousing(p.n());
        return sum;
    }

    /** @param person 人物 @param original 原来的客户登记 @return 通道存款户科目 */
    static String depositGl(String person, BankingProfile.PartyRef original) {
        return original != null && original.depositGl() != null ? original.depositGl() : "dep-mortgage-" + person;
    }

    /** 在银行档案里给各户开借款人桶和通道存款户。 */
    public static BankingProfile profile(BankingProfile base) {
        var parties = new TreeMap<>(base.parties());
        var deposits = new ArrayList<>(base.depositAccounts());
        var buckets = new TreeMap<>(base.buckets());
        for (Plan p : plans()) {
            var old = parties.get(p.person());
            if (old == null) throw new IllegalStateException("房贷户没有银行客户登记：" + p.person());
            if (!old.cashAccountId().equals(p.cashAccount())) throw new IllegalStateException("房贷户现金户不符：" + p.person());
            String gl = depositGl(p.person(), old);
            if (old.depositGl() == null) {
                parties.put(p.person(), new BankingProfile.PartyRef(old.partyId(), old.ownerId(), old.cashAccountId(), gl, old.ownerKind()));
                deposits.add(gl);
            }
            if (buckets.putIfAbsent(p.person(), new BankingProfile.RiskBucket(loanGl(p.person()), "G-mortgage-" + p.person(), loanGl(p.person()), llpGl(p.person()))) != null)
                throw new IllegalStateException("房贷户已有贷款桶：" + p.person());
        }
        var loans = new ArrayList<>(base.loanAccounts());
        var allowances = new ArrayList<>(base.llpAccounts());
        for (Plan p : plans()) {
            if (!loans.contains(loanGl(p.person()))) loans.add(loanGl(p.person()));
            if (!allowances.contains(llpGl(p.person()))) allowances.add(llpGl(p.person()));
        }
        if (base.subordinatedOwnerKey() != null && !CREDITOR.equals(base.subordinatedOwnerKey()))
            throw new IllegalStateException("次级债权人已被占用：" + base.subordinatedOwnerKey());
        if (!parties.containsKey(CREDITOR)) throw new IllegalStateException("镇集市不是银行客户：" + CREDITOR);
        return new BankingProfile(base.banks(), parties, base.custodians(), buckets, base.groups(), loans, allowances,
                deposits, base.providerKey(), CREDITOR, base.backgroundBorrowerKey());
    }

    /** 开局禀赋：各户一笔已提款的老房贷，贷款科目加本金合计；负债侧同额的历史融资（SUBT2，债权人镇集市），银行权益不变。 */
    public static BankOpening.DeclaredEndowment endowment(BankOpening.DeclaredEndowment base) {
        var banks = new TreeMap<>(base.banks());
        var old = banks.get(BANK);
        var gl = new TreeMap<>(old.gl());
        BigDecimal total = BigDecimal.ZERO.setScale(2);
        var loans = new ArrayList<>(base.loans());
        for (Plan p : plans()) {
            total = total.add(p.principal());
            if (gl.putIfAbsent(loanGl(p.person()), p.principal()) != null) throw new IllegalStateException("房贷科目已被占用：" + p.person());
            var terms = new BankState.LoanTerms(RATE_U, 0L, p.maturityMs(), BigInteger.ZERO, 0L, 0L, 0L, BankState.CURRENT, false);
            var tranche = new BankState.Tranche(p.trancheId(), "LOAN", p.principal(), p.principal(), BigDecimal.ZERO.setScale(2), terms, null);
            loans.add(new BankOpening.LoanEndowment(BANK, p.person(), new BankState.Loan(List.of(tranche))));
        }
        // e7：房贷科目改为每户一个（见上面的循环）
        if (gl.putIfAbsent(FUNDING_GL, total.negate()) != null) throw new IllegalStateException("历史融资科目已被占用");
        banks.put(BANK, new BankOpening.BankBalance(gl, old.capitalSource() == null ? "EXP-组合档银行实收资本-历史禀赋" : old.capitalSource()));
        return new BankOpening.DeclaredEndowment(banks, loans, base.deposits(), base.facilities(), base.collaterals(),
                base.origins(), base.providerOpenings(), base.source() + "/household-mortgages-" + VERSION);
    }

    /** @param p 房贷 @return 登进贷款台账（经理按 loanId 计提、核销用）的合同 */
    public static BankActions.Loan contract(Plan p) {
        return new BankActions.Loan(p.trancheId(), BANK, p.person(), p.principal(), RATE_U, p.maturityMs(),
                "住房按揭（开局前的老房贷，月供 " + p.monthly().toPlainString() + " 元，" + p.months() + " 期）",
                BankActions.LoanStatus.DRAWN, true, "historic-mortgage", p.principal(), p.trancheId());
    }

    // ------------------------------------------------------------------ 逾期与状态（从回报推出来）

    /**
     * 一户房贷到某一刻的还款情况。
     * @param paid 已按期还上的期数 @param overdue 累计逾期期数 @param arrears 还欠着的月供合计 @param consecutive 最近连续逾期期数
     */
    public record Status(int paid, int overdue, BigDecimal arrears, int consecutive) { }

    /**
     * 这户到现在的还款情况，只从银行内核自己的命令记录推出来（银行三态是唯一权威，不另记一本账）：
     * 每个扣款日先试“月供 + 欠款”（命令 town-mortgage:人:日:deposit），不够再试一期月供（…:日:m:deposit）；
     * 前者成功即欠款清零，后者成功欠款不变，两次都被拒（现金不够，银行记下拒绝）就是这一期逾期。
     * @param person 人物 @param bank 银行三态 @return 这户的还款情况
     */
    public static Status status(String person, BankState bank) {
        Plan p = plan(person);
        int paid = 0, overdue = 0, consecutive = 0;
        BigDecimal arrears = BigDecimal.ZERO.setScale(2);
        if (p == null) return new Status(0, 0, arrears, 0);
        String prefix = PREFIX + person + ":";
        TreeMap<Long, Integer> days = new TreeMap<>();      // 日 → 2 整笔成功、1 只还了一期、0 逾期
        for (var e : bank.commands().entrySet()) {
            String key = e.getKey();
            if (!key.startsWith(prefix) || !key.endsWith(":deposit")) continue;
            String rest = key.substring(prefix.length(), key.length() - ":deposit".length());
            boolean single = rest.endsWith(":m");
            if (single) rest = rest.substring(0, rest.length() - 2);
            long day;
            try { day = Long.parseLong(rest); } catch (NumberFormatException other) { continue; }
            int result = e.getValue().accepted() ? (single ? 1 : 2) : 0;
            days.merge(day, result, Math::max);
        }
        for (int result : days.values()) {
            if (result == 0) { overdue++; consecutive++; arrears = arrears.add(p.monthly()); }
            else { paid++; consecutive = 0; if (result == 2) arrears = BigDecimal.ZERO.setScale(2); }
        }
        return new Status(paid, overdue, arrears, consecutive);
    }

    // ------------------------------------------------------------------ 扣款（经银行内核）

    /** 一次扣款的结果：新的银行三态、现金账户、这次各户的结果（只写进事件，供导出和核对）。 */
    public record Settled(BankState bank, Map<String, CashLedger.CashAccount> accounts, List<WorldRuntime.Notice> notices) { }

    /**
     * 当天到期的各户扣月供。逐户独立：一户被拒不影响别户；银行内核任何一步拒绝，这户整期不扣、记逾期。
     * @param day 世界日 @param now 当刻 @param position 本帧位置 @param runId 银行运行标识
     */
    public static Settled settle(long day, long now, long position, String runId, BankState bank, BankConfig config,
                                 Map<String, CashLedger.CashAccount> accounts, CashFreeze frozen) {
        List<WorldRuntime.Notice> notices = new ArrayList<>();
        BigDecimal principalPaid = BigDecimal.ZERO.setScale(2);
        for (Plan p : plans()) {
            if (!p.dueOn(day)) continue;
            var loan = bank.loan(BANK, p.person());
            var tranche = loan == null ? null : loan.tranche(p.trancheId());
            if (tranche == null || tranche.onbook().signum() <= 0) continue;           // 还清或核销以后不再扣
            Status st = status(p.person(), bank);
            String id = PREFIX + p.person() + ":" + day;
            var ctx = new BankContext(runId, config.fingerprint(), position, now);
            BigDecimal interest = accruedInterest(tranche, now);
            BigDecimal payoff = tranche.onbook().add(interest);
            BigDecimal full = p.monthly().add(st.arrears());
            BigDecimal before = tranche.onbook();
            Attempt done = pay(bank, accounts, config, ctx, frozen, p, id, full.min(payoff), now);
            if (!done.ok() && st.arrears().signum() > 0) {
                bank = done.bank();         // 被拒也留下银行的拒绝记录
                done = pay(bank, accounts, config, ctx, frozen, p, id + ":m", p.monthly().min(payoff), now);
            }
            bank = done.bank();
            if (done.ok()) {
                accounts = done.accounts();
                principalPaid = principalPaid.add(before.subtract(done.bank().loan(BANK, p.person()).tranche(p.trancheId()).onbook()));
                notices.add(new WorldRuntime.Notice(id, id, id, true, PAID, p.cashAccount(), config.chart().reserveAccountOf(BANK), done.amount(), now));
            } else {
                notices.add(new WorldRuntime.Notice(id, id, id, false, OVERDUE, p.cashAccount(), config.chart().reserveAccountOf(BANK), p.monthly(), now));
            }
        }
        // 选项 C：当天收回的房贷本金原样还给镇集市；每 30 天按历史融资余额付一次息。
        var ctx = new BankContext(runId, config.fingerprint(), position, now);
        if (principalPaid.signum() > 0) {
            var f = funding(bank, accounts, config, ctx, BankCommand.Kind.HISTORIC_FUNDING_REPAY, FUNDING_PREFIX + day + ":repay",
                    principalPaid.min(fundingBalance(bank)));
            bank = f.bank(); accounts = f.accounts();
            notices.add(new WorldRuntime.Notice(FUNDING_PREFIX + day + ":repay", FUNDING_PREFIX + day + ":repay", FUNDING_PREFIX + day + ":repay",
                    f.ok(), FUNDING_REPAID, config.chart().reserveAccountOf(BANK), config.chart().cashAccountOf(CREDITOR), f.amount(), now));
        }
        if (day > 0 && day % CYCLE_DAYS == 0) {
            BigDecimal interest = fundingBalance(bank).multiply(FUNDING_RATE).multiply(BigDecimal.valueOf(CYCLE_DAYS))
                    .divide(BigDecimal.valueOf(365), 2, RoundingMode.HALF_UP);
            var f = funding(bank, accounts, config, ctx, BankCommand.Kind.HISTORIC_FUNDING_INTEREST, FUNDING_PREFIX + day + ":interest", interest);
            bank = f.bank(); accounts = f.accounts();
            notices.add(new WorldRuntime.Notice(FUNDING_PREFIX + day + ":interest", FUNDING_PREFIX + day + ":interest", FUNDING_PREFIX + day + ":interest",
                    f.ok(), FUNDING_INTEREST, config.chart().reserveAccountOf(BANK), config.chart().cashAccountOf(CREDITOR), f.amount(), now));
        }
        return new Settled(bank, accounts, List.copyOf(notices));
    }

    /** @param bank 银行三态 @return 历史融资余额 */
    public static BigDecimal fundingBalance(BankState bank) { return bank.gl(BANK, FUNDING_GL).negate(); }

    /** 历史融资付息或还本（金额为 0 时什么都不做）；被拒时留下银行的拒绝记录、现金不动。 */
    private static Attempt funding(BankState bank, Map<String, CashLedger.CashAccount> accounts, BankConfig config, BankContext ctx,
                                   BankCommand.Kind kind, String id, BigDecimal amount) {
        if (amount.signum() <= 0) return new Attempt(true, "ZERO", bank, accounts, amount.max(BigDecimal.ZERO).setScale(2));
        var body = new LinkedHashMap<String, String>();
        body.put("bank", BANK); body.put("payee", CREDITOR); body.put("amount", amount.setScale(2, RoundingMode.HALF_UP).toPlainString());
        var o = BankModel.apply(bank, accounts, config, ctx, new BankCommand(id, kind, body, BANK));
        return o.accepted() ? new Attempt(true, "OK", o.state(), o.accounts(), amount) : new Attempt(false, o.reason(), o.state(), accounts, amount);
    }

    /** 本户提前还款（先冲欠款，再冲本金），同一套银行命令。 */
    public static Attempt prepay(BankState bank, Map<String, CashLedger.CashAccount> accounts, BankConfig config, BankContext ctx,
                                 CashFreeze frozen, Plan p, String commandId, BigDecimal amount, long now) {
        BigDecimal before = bank.loan(BANK, p.person()).tranche(p.trancheId()).onbook();
        Attempt done = pay(bank, accounts, config, ctx, frozen, p, commandId, amount, now);
        if (!done.ok()) return done;
        BigDecimal principal = before.subtract(done.bank().loan(BANK, p.person()).tranche(p.trancheId()).onbook());
        // 选项 C：提前还的本金同一帧还给镇集市（命令号带上日子，经理页面按月汇总）
        var f = funding(done.bank(), done.accounts(), config, ctx, BankCommand.Kind.HISTORIC_FUNDING_REPAY,
                FUNDING_PREFIX + (now / DAY) + ":" + commandId + ":repay", principal.min(fundingBalance(done.bank())));
        if (!f.ok()) return new Attempt(false, "FUNDING_" + f.reason(), bank, accounts, amount);
        return new Attempt(true, "OK", f.bank(), f.accounts(), amount);
    }

    /** 一次付款的结果。 */
    public record Attempt(boolean ok, String reason, BankState bank, Map<String, CashLedger.CashAccount> accounts, BigDecimal amount) { }

    private static BigDecimal accruedInterest(BankState.Tranche tranche, long now) {
        var t = tranche.terms();
        if (t == null) return BigDecimal.ZERO.setScale(2);
        long cents = t.postedCents() - t.paidCents();
        if (now > t.lastAccruedMs()) {
            BigInteger add = BigInteger.valueOf(Math.round(tranche.onbook().movePointRight(2).doubleValue()))
                    .multiply(BigInteger.valueOf(t.rateU())).multiply(BigInteger.valueOf(now - t.lastAccruedMs()));
            cents = InterestAccrual.targetCents(t.numerator().add(add)) - t.paidCents();
        }
        return BigDecimal.valueOf(cents, 2);
    }

    /** 现金 → 通道存款 → 计提 → 付息 → 还本；任何一步被拒都整笔不算。 */
    private static Attempt pay(BankState bank, Map<String, CashLedger.CashAccount> accounts, BankConfig config, BankContext ctx,
                               CashFreeze frozen, Plan p, String id, BigDecimal amount, long now) {
        amount = amount.setScale(2, RoundingMode.HALF_UP);
        if (amount.signum() <= 0) return new Attempt(false, "ZERO", bank, accounts, amount);
        BankState b = bank; Map<String, CashLedger.CashAccount> cash = accounts;
        var dep = new LinkedHashMap<String, String>();
        dep.put("owner", p.person()); dep.put("bank", BANK); dep.put("amount", amount.toPlainString());
        var o = BankModel.apply(b, cash, config, ctx, new BankCommand(id + ":deposit", BankCommand.Kind.DEPOSIT, dep, p.person()), frozen);
        if (!o.accepted()) return new Attempt(false, o.reason(), o.state(), accounts, amount);   // 银行记下这次拒绝（逾期的凭据）
        b = o.state(); cash = o.accounts();
        var tranche = b.loan(BANK, p.person()).tranche(p.trancheId());
        if (tranche.terms().lastAccruedMs() < now) {
            var acc = new LinkedHashMap<String, String>();
            acc.put("bank", BANK); acc.put("borrower", p.person()); acc.put("tranche", p.trancheId()); acc.put("toMs", Long.toString(now));
            o = BankModel.apply(b, cash, config, ctx, new BankCommand(id + ":accrue", BankCommand.Kind.ACCRUE_LOAN, acc, BANK), frozen);
            if (!o.accepted()) return new Attempt(false, o.reason(), bank, accounts, amount);
            b = o.state(); cash = o.accounts();
            tranche = b.loan(BANK, p.person()).tranche(p.trancheId());
        }
        BigDecimal interest = tranche.terms().interestReceivable().min(amount);
        BigDecimal principal = amount.subtract(interest).min(tranche.onbook());
        if (amount.compareTo(interest.add(principal)) != 0) return new Attempt(false, "OVERPAY", bank, accounts, amount);
        if (interest.signum() > 0) {
            var pi = new LinkedHashMap<String, String>();
            pi.put("bank", BANK); pi.put("borrower", p.person()); pi.put("tranche", p.trancheId()); pi.put("amount", interest.toPlainString());
            o = BankModel.apply(b, cash, config, ctx, new BankCommand(id + ":interest", BankCommand.Kind.PAY_LOAN_INTEREST, pi, p.person()), frozen);
            if (!o.accepted()) return new Attempt(false, o.reason(), bank, accounts, amount);
            b = o.state(); cash = o.accounts();
        }
        if (principal.signum() > 0) {
            var rp = new LinkedHashMap<String, String>();
            rp.put("bank", BANK); rp.put("borrower", p.person()); rp.put("tranche", p.trancheId()); rp.put("amount", principal.toPlainString());
            o = BankModel.apply(b, cash, config, ctx, new BankCommand(id + ":repay", BankCommand.Kind.LOAN_REPAY, rp, p.person()), frozen);
            if (!o.accepted()) return new Attempt(false, o.reason(), bank, accounts, amount);
            b = o.state(); cash = o.accounts();
        }
        if (b.depositOf(BANK, p.person()).signum() != 0) return new Attempt(false, "PASS_THROUGH_NOT_EMPTY", bank, accounts, amount);
        return new Attempt(true, "OK", b, cash, amount);
    }

    // ------------------------------------------------------------------ 页面

    /** 居民页面上的房贷一栏（中文）。 */
    public static void describe(ObjectNode life, Plan p, BankState bank, long now) {
        var tranche = bank.loan(BANK, p.person()) == null ? null : bank.loan(BANK, p.person()).tranche(p.trancheId());
        Status st = status(p.person(), bank);
        var m = life.putObject("mortgage");
        long day = now / DAY;
        long next = p.nextDueDay(day + (now % DAY > 2 ? 1 : 0));
        m.put("lender", "澜衡银行").put("rate", "年息 4.5%")
                .put("balance", tranche == null ? "0.00" : tranche.onbook().toPlainString())
                .put("interestAccrued", tranche == null || tranche.terms() == null ? "0.00" : accruedInterest(tranche, now).toPlainString())
                .put("monthlyPayment", p.monthly().toPlainString())
                .put("remainingInstallments", Math.max(0, p.months() - st.paid()))
                .put("nextDueDay", next).put("nextDueDate", TownLife.dateLabel(next))
                .put("paidInstallments", st.paid()).put("overdueInstallments", st.overdue())
                .put("overdueAmount", st.arrears().toPlainString()).put("consecutiveOverdue", st.consecutive());
        if (tranche != null && tranche.writtenOff().signum() > 0)
            m.put("writtenOff", tranche.writtenOff().toPlainString());
        m.put("treatment", "每 30 天从家里的现金户自动扣一期月供还给银行（利息先扣，其余还本金）；有欠的月供时连欠款一起扣。"
                + "账上的钱不够一整期就这一期记逾期，一分不扣，利息照算。房贷不在每周账单里。连续逾期三期，银行经理会看到这笔贷款。");
        if (tranche != null && tranche.onbook().signum() > 0) m.put("prepay", "可以用 " + TOOL + " 提前还款。" + PROCEDURE);
        if (st.arrears().signum() > 0)
            m.put("warning", "房贷已有 " + st.overdue() + " 期没还上，欠 " + st.arrears().toPlainString() + " 元。可以卖股票或少花可有可无的钱，下次扣款时一起补上。");
    }

    /** 银行经理页面上的房贷一栏（中文）。 */
    public static void describeBank(ObjectNode credit, BankState bank, long now) {
        var m = credit.putObject("householdMortgages");
        BigDecimal total = BigDecimal.ZERO.setScale(2), due = BigDecimal.ZERO.setScale(2);
        int count = 0;
        long day = now / DAY, cycleStart = day - Math.floorMod(day, CYCLE_DAYS);
        var watch = m.putArray("overdueThreeOrMore");
        for (Plan p : plans()) {
            var loan = bank.loan(BANK, p.person());
            var tranche = loan == null ? null : loan.tranche(p.trancheId());
            if (tranche == null || tranche.onbook().signum() <= 0) continue;
            count++; total = total.add(tranche.onbook()); due = due.add(p.monthly());
            Status st = status(p.person(), bank);
            if (st.consecutive() >= 3)
                watch.addObject().put("loanId", p.trancheId()).put("borrower", p.person()).put("balance", tranche.onbook().toPlainString())
                        .put("consecutiveOverdue", st.consecutive()).put("overdueAmount", st.arrears().toPlainString());
        }
        BigDecimal paidInterest = BigDecimal.ZERO.setScale(2), repaid = BigDecimal.ZERO.setScale(2);
        for (var e : bank.commands().entrySet()) {
            String key = e.getKey();
            if (!key.startsWith(FUNDING_PREFIX) || !e.getValue().accepted()) continue;
            String rest = key.substring(FUNDING_PREFIX.length());
            int colon = rest.indexOf(':');
            long d;
            try { d = Long.parseLong(colon < 0 ? rest : rest.substring(0, colon)); } catch (NumberFormatException other) { continue; }
            if (d < cycleStart) continue;
            BigDecimal amount = null;
            for (String line : e.getValue().body().split("\n")) if (line.startsWith("amount=")) amount = new BigDecimal(line.substring(7));
            if (amount == null) continue;
            if (key.endsWith(":interest")) paidInterest = paidInterest.add(amount);
            else if (key.endsWith(":repay")) repaid = repaid.add(amount);
        }
        m.putObject("historicFunding").put("creditor", "镇集市（RESIDENT-SERVICES）").put("rate", "年息 3.5%")
                .put("balance", fundingBalance(bank).toPlainString()).put("interestPaidThisCycle", paidInterest.toPlainString())
                .put("principalRepaidThisCycle", repaid.toPlainString())
                .put("note", "历史融资：开局时房贷本金的资金来源，欠镇集市。每 30 天按余额付 3.5% 年息；房贷每收回一笔本金，同一天原样还给镇集市；"
                        + "核销的房贷不冲减它（损失由银行担）。本栏“本月”指从 cycleStartDay 起。");
        m.put("households", count).put("outstanding", total.toPlainString()).put("monthlyDue", due.toPlainString())
                .put("rate", "年息 4.5%").put("cycleStartDay", cycleStart)
                .put("procedure", "开局前的老房贷，每户每 30 天自动扣一期月供，每户是单独的借款人（单一客户敞口按户算）。连续逾期三期以上的列在 overdueThreeOrMore：可以继续等，"
                        + "也可以用原有的贷款损失工具按 loanId 计提拨备或核销（核销以后不再自动扣款，居民再还算收回）。不收房。"
                        + "正常还款（没有欠着的月供）的房贷不需要拨备，计提和核销都会被拒绝（MORTGAGE_PERFORMING）；拨备覆盖率只看逾期和非应计的贷款。");
    }
}
