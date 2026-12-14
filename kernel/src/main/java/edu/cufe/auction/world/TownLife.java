package edu.cufe.auction.world;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 小镇需求侧的规则层：每户的底子、九类开销、生活事件、全镇的“天气”。不调模型。
 *
 * <p>所有随机都由（种子，键）经 SHA-256 取数，逐日推演的结果只由种子决定，和账本、和谁在什么时候来问都无关，
 * 所以存档重放时每一笔账单都算得出同一个数。推演在进程里只做一遍，按天往后延伸并缓存。</p>
 *
 * <p>这是 {@code tools/townlife.py} 的逐句对应版本：改规则时两边一起改，再用 {@code main} 导出的数和 Python 对一遍。
 * 日历：一年 360 天、12 个月各 30 天；第 0 天是周一，定为 9 月 1 日。</p>
 */
public final class TownLife {
    /** 一年的天数。 */
    public static final int YEAR = 360;
    /** 这个开局冻结的种子：就是步骤 A 报告里画出来的那一年。 */
    static final String SEED = "town-d";
    /** 工资倍数：全镇周薪从 6.8 万提到约 8.3 万，让“工资 ≈ 开销”。 */
    static final double WAGE_SCALE = 1.22;
    /** 收款方：镇上的小生意和七家从居民这里直接收钱的上市公司。 */
    public static final int TOWN = 0, HYDRO = 1, RESOURCES = 2, TECH = 3, PHARMA = 4, AGED = 5, DIGITAL = 6, ENG = 7, PAYEES = 8;
    /** 九类开销。 */
    public static final int BASIC = 0, HOUSING = 1, POWER = 2, HEAT = 3, DEVICE = 4, HEALTH = 5, LIQUOR = 6, AI = 7, REPAIR = 8, CATS = 9;
    static final String[] CAT_NAMES = {"吃穿用行、教育", "房租、房贷、物业", "电", "取暖", "电子设备", "看病、减肥、保健", "酒", "AI 服务", "修房、装修"};
    /** 数量：度电、公斤煤、件酒、AI 席位·月、台设备、次维修、人次买感冒药、修房单、装修单。 */
    public static final int Q_KWH = 0, Q_COAL = 1, Q_LIQUOR = 2, Q_SEAT = 3, Q_DEVICE = 4, Q_FIX = 5, Q_COLD = 6, Q_REPAIR = 7, Q_RENO = 8, QTYS = 9;
    /** 苗头：买感冒药的人、买酒的户、装修开工、设备售出、看病的人。 */
    public static final int S_COLD = 0, S_LIQUOR = 1, S_RENO = 2, S_DEVICE = 3, S_VISIT = 4, SIGNALS = 5;
    private static final int COUNT = 100, HORIZON = 3 * YEAR + 60;
    /** 每类开销里“可买可不买”的那一份：手头宽了多花、紧了少花的就是这一份。 */
    private static final double[] OPTIONAL = {0.25, 0.0, 0.10, 0.10, 0.60, 0.30, 1.00, 1.00, 0.40};
    /** 镇外的客商一年来买多少（元，起步时的量），按收款方排：电 3 万、电子设备 12 万、药 10 万、酒 12 万、AI 服务 20 万（互联网生意，在线卖到镇外）。 */
    private static final double[] EXPORT_YEAR = {0, 30_000, 0, 120_000, 100_000, 120_000, 200_000, 0};
    /** 镇外的需求每年涨百分之几：实物 4%，互联网生意 8%。 */
    private static final double EXPORT_GROWTH = 0.04, ONLINE_GROWTH = 0.08;
    private static final double PRICE_POWER = 0.40, PRICE_COAL = 3.00, PRICE_LIQUOR = 40.0, PRICE_AI = 100.0;
    private static final String ADULT = "大人", ELDER = "老人", KID = "孩子";
    private static final String RENT = "租房", OLD = "自有老房", OWN = "自有住房";
    private static final String PHONE = "手机", PC = "电脑", HOME = "家用电子";
    private static final String[] MONTHS = {"9月", "10月", "11月", "12月", "1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月"};
    private static final int[] RESERVE_WEEKS = {8, 12, 6, 8, 10, 4, 4, 6};
    private static final String[] GOALS = {"分段维修旧房", "换租押金与首期租金", "进修学费和教材", "更换通勤工具", "孩子的兴趣课", "家用设备检修", "探亲旅行", "添置厨具"};
    private static final List<String> DESK_POSTS = List.of("小学教师", "代账会计", "图书管理员", "客服专员", "测试员", "资料管理员", "信贷资料员", "销售内勤", "幼儿园老师");

    private TownLife() { }

    // ---------------------------------------------------------------- 随机：按（种子，键）取数

    private static final ThreadLocal<MessageDigest> SHA = ThreadLocal.withInitial(() -> {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    });

    /** [0,1) 的均匀数；同样的键永远得到同样的数。 */
    static double u(Object... key) {
        StringBuilder text = new StringBuilder(48);
        for (int i = 0; i < key.length; i++) {
            if (i > 0) text.append('|');
            text.append(key[i]);
        }
        byte[] hash = SHA.get().digest(text.toString().getBytes(StandardCharsets.UTF_8));
        return new BigInteger(1, Arrays.copyOf(hash, 8)).doubleValue() * 0x1.0p-64;
    }

    /** 标准正态（Wichura AS241，与 Python statistics.NormalDist.inv_cdf 同一算法）。 */
    static double z(Object... key) {
        double p = Math.min(Math.max(u(key), 1e-9), 1 - 1e-9);
        double q = p - 0.5;
        if (Math.abs(q) <= 0.425) {
            double r = 0.180625 - q * q;
            double num = (((((((2.5090809287301226727e+3 * r + 3.3430575583588128105e+4) * r + 6.7265770927008700853e+4) * r
                    + 4.5921953931549871457e+4) * r + 1.3731693765509461125e+4) * r + 1.9715909503065514427e+3) * r
                    + 1.3314166789178437745e+2) * r + 3.3871328727963666080e+0) * q;
            double den = (((((((5.2264952788528545610e+3 * r + 2.8729085735721942674e+4) * r + 3.9307895800092710610e+4) * r
                    + 2.1213794301586595867e+4) * r + 5.3941960214247511077e+3) * r + 6.8718700749205790830e+2) * r
                    + 4.2313330701600911252e+1) * r + 1.0);
            return num / den;
        }
        double r = q <= 0.0 ? p : 1.0 - p;
        r = StrictMath.sqrt(-StrictMath.log(r));
        double num, den;
        if (r <= 5.0) {
            r = r - 1.6;
            num = (((((((7.74545014278341407640e-4 * r + 2.27238449892691845833e-2) * r + 2.41780725177450611770e-1) * r
                    + 1.27045825245236838258e+0) * r + 3.64784832476320460504e+0) * r + 5.76949722146069140550e+0) * r
                    + 4.63033784615654529590e+0) * r + 1.42343711074968357734e+0);
            den = (((((((1.05075007164441684324e-9 * r + 5.47593808499534494600e-4) * r + 1.51986665636164571966e-2) * r
                    + 1.48103976427480074590e-1) * r + 6.89767334985100004550e-1) * r + 1.67638483018380384940e+0) * r
                    + 2.05319162663775882187e+0) * r + 1.0);
        } else {
            r = r - 5.0;
            num = (((((((2.01033439929228813265e-7 * r + 2.71155556874348757815e-5) * r + 1.24266094738807843860e-3) * r
                    + 2.65321895265761230930e-2) * r + 2.96560571828504891230e-1) * r + 1.78482653991729133580e+0) * r
                    + 5.46378491116411436990e+0) * r + 6.65790464350110377720e+0);
            den = (((((((2.04426310338993978564e-15 * r + 1.42151175831644588870e-7) * r + 1.84631831751005468180e-5) * r
                    + 7.86869131145613259100e-4) * r + 1.48753612908506148525e-2) * r + 1.36929880922735805310e-1) * r
                    + 5.99832206555887937690e-1) * r + 1.0);
        }
        double x = num / den;
        return q < 0.0 ? -x : x;
    }

    private static double between(double lo, double hi, Object... key) { return lo + (hi - lo) * u(key); }

    private static int pick(int[] weights, Object... key) {
        int sum = 0;
        for (int w : weights) sum += w;
        double x = u(key) * sum, acc = 0;
        for (int i = 0; i < weights.length; i++) {
            acc += weights[i];
            if (x < acc) return i;
        }
        return weights.length - 1;
    }

    // ---------------------------------------------------------------- 日历和节庆

    /** @param month 月 @param day 日 @return 这一天是一年里的第几天（9 月 1 日为 0） */
    public static int doy(int month, int day) { return Math.floorMod(month - 9, 12) * 30 + day - 1; }

    /** @param d 世界日 @return “几月几日” */
    public static String dateLabel(long d) { int x = (int) Math.floorMod(d, (long) YEAR); return MONTHS[x / 30] + (x % 30 + 1) + "日"; }

    /** 节庆：名称、开始日、结束日、提前几天开始备货、酒的倍数、日常开销的倍数、是否送礼。 */
    private record Festival(String name, int start, int end, int lead, double liquor, double basic, boolean gift) { }
    private static final Festival[] FESTIVALS = {
            new Festival("中秋", doy(9, 15), doy(9, 15), 10, 2.3, 1.10, true), new Festival("丰收节", doy(10, 10), doy(10, 12), 5, 1.5, 1.05, false),
            new Festival("冬至", doy(12, 22), doy(12, 22), 4, 1.4, 1.00, false), new Festival("年节", doy(1, 28), doy(2, 4), 14, 3.6, 1.35, true),
            new Festival("元宵", doy(2, 15), doy(2, 15), 3, 1.5, 1.05, false), new Festival("端午", doy(5, 5), doy(5, 5), 6, 1.8, 1.08, false),
            new Festival("夏夜集", doy(7, 15), doy(7, 17), 4, 1.5, 1.03, false)};

    private static double festivalMult(int d, boolean liquor) {
        int x = d % YEAR; double best = 1.0;
        for (Festival f : FESTIVALS) {
            if (f.start - f.lead <= x && x <= f.end) {
                double ramp = Math.min(1.0, (x - (f.start - f.lead) + 1) / (double) Math.max(1, f.lead - 1));
                best = Math.max(best, 1 + ((liquor ? f.liquor : f.basic) - 1) * ramp);
            }
        }
        return best;
    }

    /** @param d 世界日 @return 当天是哪个节，不是节日为 null */
    public static String festivalOn(long d) {
        int x = (int) Math.floorMod(d, (long) YEAR);
        for (Festival f : FESTIVALS) if (f.start <= x && x <= f.end) return f.name;
        return null;
    }

    /** @param d 世界日 @return 未来两周内最近的节日和还有几天，例如“年节（还有 9 天）”；没有为 null */
    public static String festivalAhead(long d) {
        int x = (int) Math.floorMod(d, (long) YEAR);
        for (int k = 1; k <= 14; k++)
            for (Festival f : FESTIVALS) if (f.start == (x + k) % YEAR) return f.name + "（还有 " + k + " 天）";
        return null;
    }

    // ---------------------------------------------------------------- 全镇的“天气”

    /** 气温、寒潮热浪、风雨、流感、消费信心、AI 热、减肥热。每天一个数，事先不知道，但有规律。 */
    static final class Weather {
        final double[] base = new double[HORIZON], temp = new double[HORIZON], storm = new double[HORIZON], flu = new double[HORIZON],
                conf = new double[HORIZON], outside = new double[HORIZON], aiHype, diet;
        final int[] wave = new int[HORIZON];        // 0 平常，-1 寒潮，1 热浪
        final int launchDay;

        Weather(String seed) {
            int n = HORIZON;
            for (int d = 0; d < n; d++) base[d] = 14 + 13 * StrictMath.cos(2 * Math.PI * (d - doy(7, 20)) / YEAR);
            double[] noise = new double[n], shock = new double[n];
            double e = 0.0;
            for (int d = 0; d < n; d++) { e = 0.75 * e + 2.0 * z(seed, "temp", d); noise[d] = e; }
            int d = 0;
            while (d < n) {
                if (base[d] < 10 && u(seed, "cold-wave", d) < 0.022) {
                    int length = 3 + (int) (u(seed, "cold-len", d) * 4); double depth = between(5, 9, seed, "cold-depth", d);
                    for (int k = 0; k < length; k++) if (d + k < n) { shock[d + k] -= depth * (k == 0 ? 0.6 : k < length - 1 ? 1.0 : 0.5); wave[d + k] = -1; }
                    d += length + 4; continue;
                }
                if (base[d] > 23 && u(seed, "heat-wave", d) < 0.022) {
                    int length = 3 + (int) (u(seed, "heat-len", d) * 5); double depth = between(3, 6, seed, "heat-depth", d);
                    for (int k = 0; k < length; k++) if (d + k < n) { shock[d + k] += depth; wave[d + k] = 1; }
                    d += length + 4; continue;
                }
                d++;
            }
            for (d = 0; d < n; d++) temp[d] = base[d] + noise[d] + shock[d];
            for (d = 0; d < n; d++) {
                double p = base[d] > 20 ? 0.035 : base[d] < 3 ? 0.015 : 0.008;
                if (u(seed, "storm", d) < p) storm[d] = between(0.6, 2.0, seed, "storm-sev", d);
            }
            d = 5;
            while (d < n) {
                double sum = 0; int from = Math.max(0, d - 7);
                for (int k = from; k < d; k++) sum += temp[k];
                double t7 = sum / Math.min(7, d);
                double cold = Math.min(1.0, Math.max(0.0, (12 - t7) / 14));
                if (u(seed, "flu-start", d) < 0.004 + 0.035 * cold) {
                    double peak = between(0.45, 1.0, seed, "flu-peak", d); int rise = 9 + (int) (u(seed, "flu-rise", d) * 8);
                    double tau = between(13, 24, seed, "flu-tau", d); int end = d;
                    for (int k = 0; k < 140; k++) {
                        if (d + k >= n) break;
                        double v = peak * (k < rise ? k / (double) rise : StrictMath.exp(-(k - rise) / tau));
                        flu[d + k] = Math.max(flu[d + k], v);
                        if (v > 0.12 || k < rise) end = d + k;
                    }
                    d = end + 15; continue;
                }
                d++;
            }
            Arrays.fill(conf, 1.0);
            double c = 0.0;
            for (int w = 0; w < n / 7 + 2; w++) {
                double next = 0.86 * c + 0.022 * z(seed, "conf", w);
                for (int k = 0; k < 7; k++) {
                    int day = w * 7 + k;
                    if (day < n) conf[day] = Math.min(1.15, Math.max(0.85, 1 + c + (next - c) * k / 7));
                }
                c = next;
            }
            // 镇外的景气：围着 1 一个月一个月地慢慢游走，有好年景也有坏年景
            double o = 0.0;
            for (int m = 0; m < n / 30 + 2; m++) {
                double next = 0.90 * o + 0.07 * z(seed, "outside", m);
                for (int k = 0; k < 30; k++) {
                    int day = m * 30 + k;
                    if (day < n) outside[day] = Math.min(1.35, Math.max(0.70, 1 + o + (next - o) * k / 30));
                }
                o = next;
            }
            List<double[]> starts = new ArrayList<>();
            starts.add(new double[]{between(40, 150, seed, "ai-t0"), between(1.0, 1.4, seed, "ai-peak")});
            if (u(seed, "ai-second") < 0.5) starts.add(new double[]{between(230, 330, seed, "ai-t1"), between(0.3, 0.7, seed, "ai-peak2")});
            aiHype = waves(n, 0.35, starts, 50, 35, 85, 0.2);
            starts = new ArrayList<>();
            if (u(seed, "diet-a") < 0.75) starts.add(new double[]{between(doy(2, 8), doy(3, 10), seed, "diet-ta"), between(0.4, 0.8, seed, "diet-pa")});
            if (u(seed, "diet-b") < 0.85) starts.add(new double[]{between(doy(4, 1), doy(5, 20), seed, "diet-tb"), between(0.5, 1.0, seed, "diet-pb")});
            if (u(seed, "diet-c") < 0.3) starts.add(new double[]{between(doy(9, 20), doy(11, 20), seed, "diet-tc"), between(0.3, 0.6, seed, "diet-pc")});
            diet = waves(n, 0.08, starts, 24, 18, 40, 0.0);
            launchDay = (int) between(150, 290, seed, "launch");
        }

        private static double[] waves(int n, double base, List<double[]> starts, int rise, int hold, int fall, double tail) {
            double[] out = new double[n];
            Arrays.fill(out, base);
            for (double[] start : starts) {
                int t0 = (int) start[0]; double peak = start[1];
                for (int d = t0; d < n; d++) {
                    int k = d - t0; double v;
                    if (k < rise) v = peak / (1 + StrictMath.exp(-(k - rise * 0.55) / (rise * 0.13)));
                    else if (k < rise + hold) v = peak;
                    else v = peak * (tail + (1 - tail) * StrictMath.exp(-(k - rise - hold) / (fall / 2.2)));
                    out[d] += v;
                }
            }
            return out;
        }

        /** 公开的流感通报：0 无、1 提示、2 流行、3 高发。 */
        int fluLevel(int d) { double f = flu[d]; return f < 0.12 ? 0 : f < 0.3 ? 1 : f < 0.6 ? 2 : 3; }
    }

    // ---------------------------------------------------------------- 每户的底子

    private static final class Person {
        final String kind; final int key;
        int sickUntil = -1, immuneUntil = -1, dietUntil = -1, dietNext = -1, dietCool = -1, aiNext = -1, birthday;
        boolean chronic, dietProne;
        Person(String kind, int key) { this.kind = kind; this.key = key; }
    }

    private static final class Device {
        final String kind; final int i;
        double life, age; int gen, waiting, serial;
        Device(String kind, int i) { this.kind = kind; this.i = i; }
        int life0() { return PHONE.equals(kind) ? 540 : PC.equals(kind) ? 1260 : 1620; }
        double basic() { return PHONE.equals(kind) ? 650 : PC.equals(kind) ? 1700 : 950; }
        double fancy() { return PHONE.equals(kind) ? 1150 : PC.equals(kind) ? 2800 : 1500; }
    }

    private static final class Household {
        final int n, j; final String post, employer, tenure; final boolean investor, mortgage;
        final double baseWage, bill0, reserve, thrift;
        final int drink, tech, liquorDay, healthDay, raiseDoy;
        int health, weddingDay = -1, babyDay = -1, fullmoonDay = -1, stockupDay = -1, fluSeen, newbornUntil = -1, leakUntil = -1, wishLast;
        double cash, sinceReno, wageScale = WAGE_SCALE;
        final List<Person> persons = new ArrayList<>();
        final List<Device> devices = new ArrayList<>();
        final List<double[]> renoPlan = new ArrayList<>(), majorPlan = new ArrayList<>();

        Household(String seed, int n, double cash) {
            this.n = n; this.j = (n - 1) % 8; this.cash = cash;
            var p = HouseholdLife.townPost(n, true);
            post = p.name(); employer = p.employer(); investor = HouseholdLife.investor(true, n);
            baseWage = HouseholdLife.weeklyWage(COUNT, n).doubleValue(); bill0 = HouseholdLife.essentialBill(COUNT, n).doubleValue();
            reserve = RESERVE_WEEKS[j] * bill0;
            int[][] mix = {{2, 0, 0}, {1, 1, 0}, {1, 0, 0}, {2, 1, 0}, {1, 0, 1}, {2, 0, 0}, {3, 0, 0}, {1, 0, 0}};
            int adults = mix[j][0], elders = mix[j][1], kids = mix[j][2];
            if (j == 1 && r(seed, "elder2") < 0.4) elders++;
            if (j == 1 && r(seed, "adult2") < 0.5) adults++;
            if (j == 3 && r(seed, "kid") < 0.5) kids++;
            if (j == 4 && r(seed, "adult2") < 0.65) adults++;
            if (j == 4 && r(seed, "kid2") < 0.25) kids++;
            if (j == 5 && r(seed, "kid") < 0.45) kids++;
            if (j == 0 && r(seed, "kid") < 0.3) kids++;
            if (j == 6 && r(seed, "elder") < 0.4) { elders++; adults--; }
            if ("退休工人".equals(post)) {
                elders += Math.max(1, adults - 1);
                int left = Math.max(0, adults - elders);
                adults = left != 0 ? left : elders >= 2 ? 0 : 1;
            }
            for (int i = 0; i < adults; i++) persons.add(new Person(ADULT, i));
            for (int i = 0; i < elders; i++) persons.add(new Person(ELDER, 10 + i));
            for (int i = 0; i < kids; i++) persons.add(new Person(KID, 20 + i));
            for (Person x : persons) {
                x.birthday = (int) (r(seed, "birthday", x.key) * YEAR);
                x.chronic = r(seed, "chronic", x.key) < (ELDER.equals(x.kind) ? 0.62 : ADULT.equals(x.kind) ? 0.10 : 0.0);
                x.dietProne = ADULT.equals(x.kind) && r(seed, "diet-prone", x.key) < 0.36;
            }
            tenure = n % 4 == 2 ? RENT : n % 3 == 1 ? OLD : OWN;
            mortgage = OWN.equals(tenure) && r(seed, "mortgage") < 0.5;
            sinceReno = RENT.equals(tenure) ? 0 : between(0, 14, seed, "hh", n, "reno");
            drink = pick(new int[]{30, 40, 22, 8}, seed, "hh", n, "drink");
            int h = pick(new int[]{40, 40, 20}, seed, "hh", n, "health");
            if (elders > 0 && h == 0 && r(seed, "health-elder") < 0.5) h = 1;
            health = h;
            tech = pick(new int[]{35, 45, 20}, seed, "hh", n, "tech");
            thrift = between(0.85, 1.15, seed, "hh", n, "thrift");
            liquorDay = new int[]{4, 5, 5, 6, 2}[(int) (r(seed, "liquor-day") * 5)];
            healthDay = (int) (r(seed, "health-day") * 7);
            int phones = adults + elders;
            for (int i = 0; i < kids; i++) if (r(seed, "kid-phone", i) < 0.4) phones++;
            int pcs = (r(seed, "pc") < 0.75 ? 1 : 0) + (tech == 2 || r(seed, "pc2") < 0.2 ? 1 : 0);
            int homes = 1 + (r(seed, "home2") < 0.55 ? 1 : 0) + (tech == 2 ? 1 : 0);
            String[] kinds = {PHONE, PC, HOME}; int[] counts = {phones, pcs, homes};
            for (int k = 0; k < 3; k++) {
                for (int i = 0; i < counts[k]; i++) {
                    Device dev = new Device(kinds[k], i);
                    dev.life = dev.life0() * StrictMath.exp(0.25 * z(seed, "hh", n, "life", kinds[k], i));
                    dev.age = u(seed, "hh", n, "age0", kinds[k], i) * dev.life * 0.95;
                    devices.add(dev);
                }
            }
            for (Person x : persons)
                if (ADULT.equals(x.kind) && r(seed, "ai0", x.key) < new double[]{0.02, 0.10, 0.40}[tech]) x.aiNext = (int) (r(seed, "ai0-day", x.key) * 30);
            raiseDoy = (int) (r(seed, "raise") * YEAR);
            wishLast = -(int) (r(seed, "wish0") * 200);
        }

        private double r(String seed, Object... key) {
            Object[] full = new Object[key.length + 3];
            full[0] = seed; full[1] = "hh"; full[2] = n;
            System.arraycopy(key, 0, full, 3, key.length);
            return u(full);
        }

        int count(String kind) { int c = 0; for (Person p : persons) if (kind.equals(p.kind)) c++; return c; }
        double wage() { return baseWage * wageScale; }
    }

    /** 一件生活事件。 */
    public record Event(int day, int household, String kind, String text, double amount) { }

    /** 某一天全镇的结果。 */
    private static final class Day {
        final double[] payee = new double[PAYEES], payeeOptional = new double[PAYEES], qty = new double[QTYS], wage = new double[COUNT], bonus = new double[COUNT];
        final double[][] self = new double[COUNT][CATS];
        final int[] signal = new int[SIGNALS];
        int sick, aiSeats, dieting;
    }

    // ---------------------------------------------------------------- 全镇逐日推演

    private static final class Sim {
        final String seed; final Weather w; final Household[] hh = new Household[COUNT];
        final List<Day> days = new ArrayList<>(); final List<Event> events = new ArrayList<>();
        final int adultsTotal;
        double aiShare, dietShare; Day today; int d;

        Sim(String seed) {
            this.seed = seed; w = new Weather(seed);
            long[] cash = HouseholdMarketOpening.openingCashCents(COUNT);
            int adults = 0;
            for (int n = 1; n <= COUNT; n++) { hh[n - 1] = new Household(seed, n, cash[n - 1] / 100.0); adults += hh[n - 1].count(ADULT); }
            adultsTotal = adults;
        }

        void ensure(int day) {
            if (day >= HORIZON) throw new IllegalStateException("小镇规则层只推演到第 " + HORIZON + " 天");
            while (days.size() <= day) step();
        }

        private void step() {
            d = days.size(); today = new Day();
            int seats = 0, dieting = 0;
            for (Household h : hh) for (Person p : h.persons) { if (p.aiNext >= 0) seats++; if (p.dietUntil >= d) dieting++; }
            aiShare = seats / (double) adultsTotal; dietShare = dieting / (double) adultsTotal;
            today.aiSeats = seats; today.dieting = dieting;
            for (Household h : hh) day(h);
            int sick = 0;
            for (Household h : hh) for (Person p : h.persons) if (p.sickUntil >= d) sick++;
            today.sick = sick;
            days.add(today);
        }

        private void spend(Household h, int cat, int payee, double amount, int unit, double qty, boolean payerSelf) {
            if (amount <= 0) return;
            today.payee[payee] += amount;
            if (payerSelf) today.payeeOptional[payee] += amount * OPTIONAL[cat];
            if (unit >= 0) today.qty[unit] += qty;
            if (payerSelf) { h.cash -= amount; today.self[h.n - 1][cat] += amount; }
        }

        private void spend(Household h, int cat, int payee, double amount) { spend(h, cat, payee, amount, -1, 0, true); }

        private void event(Household h, String kind, String text, double amount) { events.add(new Event(d, h.n, kind, text, amount)); }

        private boolean can(Household h, double cost, double weeks) { return h.cash - cost >= h.reserve * weeks; }

        private static String f0(double v) { return String.format(java.util.Locale.ROOT, "%.0f", v); }

        private void day(Household h) {
            int n = h.n, x = d % YEAR; double T = w.temp[d], conf = w.conf[d];
            if (d % 7 == (n + 2) % 7) { h.cash += h.wage(); today.wage[n - 1] = h.wage(); }
            if (x == h.raiseDoy && d > 0 && !h.investor && u(seed, n, d, "raise") < 0.45) {
                double pct = between(0.02, 0.05, seed, n, d, "raise-pct"); h.wageScale *= 1 + pct;
                event(h, "涨薪", "涨薪 " + f0(pct * 100) + "%", 0);
            }
            if (x == doy(1, 18) && !h.investor) {
                double weeks = h.employer != null ? between(2.0, 4.0, seed, n, d, "bonus") : between(1.0, 2.0, seed, n, d, "bonus");
                double bonus = h.wage() * weeks; h.cash += bonus; today.bonus[n - 1] = bonus;
                event(h, "年终奖", "发年终奖 " + f0(bonus) + " 元", bonus);
            }
            // 一、吃穿用行、教育 → 镇上的小生意
            double basic = h.bill0 / 7 * 0.60 * (0.8 + 0.2 * conf * h.thrift) * festivalMult(d, false) * (h.newbornUntil >= d ? 1.12 : 1.0);
            spend(h, BASIC, TOWN, basic);
            int kids = h.count(KID);
            if (kids > 0 && (x == doy(9, 1) + n % 5 || x == doy(3, 1) + n % 5)) {
                double fee = 0;
                for (int i = 0; i < kids; i++) fee += between(500, 900, seed, n, x, "tuition", i);
                spend(h, BASIC, TOWN, fee); event(h, "开学", "开学交学费 " + f0(fee) + " 元", fee);
            }
            // 每户的心愿：攒够了钱才去办，办一次歇半年以上
            if (d - h.wishLast > 180 && u(seed, n, d, "wish") < 0.006 * StrictMath.pow(conf, 3)) {
                double cost = h.bill0 * between(3, 6, seed, n, d, "wish-cost");
                if (h.cash >= h.reserve + cost && !(h.j == 0 && RENT.equals(h.tenure))) {
                    h.wishLast = d;
                    if (h.j == 0) spend(h, REPAIR, ENG, cost, Q_REPAIR, 1, true);
                    else if (h.j == 5) { spend(h, DEVICE, TECH, cost * 0.5, Q_FIX, 1, true); spend(h, BASIC, TOWN, cost * 0.5); }
                    else spend(h, BASIC, TOWN, cost);
                    event(h, "心愿", "攒够了钱，办了一件惦记的事：" + GOALS[h.j] + "，花 " + f0(cost) + " 元", cost);
                }
            }
            // 二、住房 → 房东和物业
            spend(h, HOUSING, TOWN, h.bill0 / 7 * (RENT.equals(h.tenure) ? 0.34 : h.mortgage ? 0.38 : 0.06));
            // 三、电 → 清峦水电
            double cdd = Math.max(0.0, T - 24), hdd = Math.max(0.0, 14 - T), sq = StrictMath.sqrt(h.persons.size());
            double kwh = (3.5 + 2.0 * h.persons.size() + 0.4 * h.devices.size() + 0.9 * cdd * sq + 0.10 * hdd * sq) * (d % 7 >= 5 ? 1.05 : 1.0);
            spend(h, POWER, HYDRO, kwh * PRICE_POWER, Q_KWH, kwh, true);
            // 四、取暖 → 朔川资源
            if (hdd > 0) {
                double ins = OLD.equals(h.tenure) ? 1.35 : RENT.equals(h.tenure) ? 1.15 : 1.0;
                double kg = 0.20 * hdd * ins * (0.8 + 0.1 * h.persons.size());
                spend(h, HEAT, RESOURCES, kg * PRICE_COAL, Q_COAL, kg, true);
            }
            devices(h, conf);
            health(h, T, conf);
            liquor(h, T, conf);
            ai(h);
            house(h, T, conf);
            family(h);
        }

        // --- 电子设备 ---
        private boolean buyDevice(Household h, Device dev, String why, boolean forceBasic) {
            boolean newGen = d >= w.launchDay;
            boolean wantFancy = !forceBasic && (h.tech == 2 || (h.tech == 1 && u(seed, h.n, d, "tier", dev.kind, dev.i) < 0.35));
            double price = wantFancy ? dev.fancy() : dev.basic();
            if (wantFancy && !can(h, price, 1.0)) { price = dev.basic(); wantFancy = false; }
            if (!forceBasic && !can(h, price, 0.5)) return false;
            dev.serial++;
            dev.life = dev.life0() * StrictMath.exp(0.25 * z(seed, "hh", h.n, "life", dev.kind, dev.i, dev.serial));
            dev.age = 0.0; dev.waiting = 0; dev.gen = newGen ? 1 : 0;
            spend(h, DEVICE, TECH, price, Q_DEVICE, 1, true); today.signal[S_DEVICE]++;
            event(h, "换设备", why + "，买了" + (newGen && wantFancy ? "新一代" : wantFancy ? "新款" : "基本款") + dev.kind + " " + f0(price) + " 元", price);
            return true;
        }

        private void devices(Household h, double conf) {
            double boost = 1.0;
            if (0 <= d - w.launchDay && d - w.launchDay < 70) boost = 1 + 7.0 * StrictMath.exp(-(d - w.launchDay) / 22.0);
            for (Device dev : h.devices) {
                dev.age += 1; double rel = dev.age / dev.life;
                if (dev.waiting != 0) {
                    dev.waiting++;
                    boolean must = PHONE.equals(dev.kind) && dev.waiting > 21;
                    if (must || u(seed, h.n, d, "retry", dev.kind, dev.i) < 0.15) buyDevice(h, dev, "旧" + dev.kind + "不能用了", must);
                    continue;
                }
                if (u(seed, h.n, d, "break", dev.kind, dev.i) < 0.00012 + 0.0009 * StrictMath.pow(rel, 4)) {
                    if (rel < 0.7 && u(seed, h.n, d, "fixable", dev.kind, dev.i) < 0.7) {
                        double cost = dev.basic() * between(0.14, 0.24, seed, h.n, d, "fix", dev.kind, dev.i);
                        spend(h, DEVICE, TECH, cost, Q_FIX, 1, true);
                        event(h, "设备坏了", dev.kind + "坏了，修好花 " + f0(cost) + " 元", cost);
                    } else if (!buyDevice(h, dev, dev.kind + "坏了修不好", false)) {
                        dev.waiting = 1; event(h, "设备坏了", dev.kind + "坏了，手头紧，先凑合", 0);
                    }
                    continue;
                }
                if (rel >= 1.0) {
                    if (u(seed, h.n, d, "wear", dev.kind, dev.i) < 0.03 && !buyDevice(h, dev, dev.kind + "用旧了", false)) dev.waiting = 1;
                    continue;
                }
                double eager = (h.tech == 2 ? 0.0015 : h.tech == 1 ? 0.0002 : 0.0) * conf * conf;
                if (!HOME.equals(dev.kind) && boost > 1 && dev.gen == 0) eager *= boost;
                if (eager != 0 && rel > 0.4 && h.cash > h.reserve + 2.5 * dev.fancy() && u(seed, h.n, d, "upgrade", dev.kind, dev.i) < eager)
                    buyDevice(h, dev, boost == 1 ? "想换新的" : "新一代上市", false);
            }
        }

        // --- 看病、保健、减肥 ---
        private void health(Household h, double T, double conf) {
            double F = w.flu[d], cold = Math.min(1.0, Math.max(0.0, (12 - T) / 14));
            boolean someoneSick = false;
            for (Person p : h.persons) if (p.sickUntil >= d) { someoneSick = true; break; }
            for (Person p : h.persons) {
                if (p.sickUntil < d && p.immuneUntil < d) {
                    double age = KID.equals(p.kind) ? 1.5 : ELDER.equals(p.kind) ? 1.3 : 1.0;
                    double prob = 0.0011 * age * (1 + 0.5 * cold) * (1 + 9 * F) * (someoneSick ? 3.0 : 1.0);
                    if (u(seed, h.n, d, "ill", "p", p.key) < prob) {
                        boolean isFlu = u(seed, h.n, d, "isflu", "p", p.key) < F * 0.85;
                        p.sickUntil = d + 4 + (int) (u(seed, h.n, d, "ill-len", "p", p.key) * (isFlu ? 6 : 4)); p.immuneUntil = p.sickUntil + 20;
                        double drug = isFlu ? between(140, 320, seed, h.n, d, "drug", "p", p.key) : between(45, 110, seed, h.n, d, "drug", "p", p.key);
                        spend(h, HEALTH, PHARMA, drug, Q_COLD, 1, true); today.signal[S_COLD]++;
                        if (u(seed, h.n, d, "visit", "p", p.key) < (isFlu ? 0.8 : 0.35)) { spend(h, HEALTH, TOWN, 30); today.signal[S_VISIT]++; }
                        event(h, isFlu ? "流感" : "感冒", "家里" + p.kind + "得了" + (isFlu ? "流感" : "感冒") + "，买药 " + f0(drug) + " 元", drug);
                        if (isFlu && ELDER.equals(p.kind) && u(seed, h.n, d, "hosp", "p", p.key) < 0.05) {
                            double cost = between(2500, 6000, seed, h.n, d, "hosp-cost", "p", p.key);
                            spend(h, HEALTH, PHARMA, cost * 0.55); spend(h, HEALTH, TOWN, cost * 0.45);
                            event(h, "大病", "老人流感转重住院，花 " + f0(cost) + " 元", cost);
                        }
                    }
                }
                if (p.chronic && d % 30 == (int) (u(seed, "hh", h.n, "refill", p.key) * 30))
                    spend(h, HEALTH, PHARMA, between(110, 260, seed, "hh", h.n, "refill-cost", p.key));
                if (!p.chronic && !KID.equals(p.kind) && u(seed, h.n, d, "chronic", "p", p.key) < (ELDER.equals(p.kind) ? 0.05 : 0.008) / YEAR) {
                    p.chronic = true; event(h, "慢性病", "家里" + p.kind + "查出慢性病，以后每月要续药", 0);
                }
                double rate = ELDER.equals(p.kind) ? 0.05 : ADULT.equals(p.kind) ? 0.012 : 0.005;
                if (u(seed, h.n, d, "major", "p", p.key) < rate / YEAR) {
                    double cost = between(6000, 24000, seed, h.n, d, "major-cost", "p", p.key); int parts = 6;
                    for (int k = 0; k < parts; k++) h.majorPlan.add(new double[]{d + 7 * k, cost * 0.55 / parts, cost * 0.45 / parts});
                    event(h, "大病", "家里" + p.kind + "生了大病，六周里要花 " + f0(cost) + " 元", cost);
                }
                if (u(seed, h.n, d, "injury", "p", p.key) < 0.015 / YEAR) {
                    double cost = between(800, 3000, seed, h.n, d, "injury-cost", "p", p.key);
                    spend(h, HEALTH, PHARMA, cost * 0.5); spend(h, HEALTH, TOWN, cost * 0.5);
                    event(h, "受伤", "家里" + p.kind + "意外受伤，花 " + f0(cost) + " 元", cost);
                }
                if (p.dietProne) {
                    if (p.dietUntil >= d) {
                        if (d == p.dietNext) {
                            double quit = 0.30 + 0.35 * Math.max(0.0, 0.6 - w.diet[d]) + (!can(h, 260, 0.5) ? 0.3 : 0.0);
                            if (u(seed, h.n, d, "diet-quit", "p", p.key) < quit) { p.dietUntil = d - 1; p.dietCool = d + 120; event(h, "减肥", "减肥坚持不下去，停了", 0); }
                            else { spend(h, HEALTH, PHARMA, 260); p.dietNext = d + 30; p.dietUntil = d + 30; }
                        }
                    } else if (p.dietCool < d) {
                        double prob = 0.012 * w.diet[d] * (0.5 + 2.5 * dietShare);
                        if (u(seed, h.n, d, "diet-join", "p", p.key) < prob && can(h, 260, 0.5)) {
                            p.dietUntil = d + 30; p.dietNext = d + 30;
                            spend(h, HEALTH, PHARMA, 260); event(h, "减肥", "跟着减肥热开始减肥，每月买减肥药 260 元", 260);
                        }
                    }
                }
            }
            while (!h.majorPlan.isEmpty() && h.majorPlan.get(0)[0] <= d) {
                double[] part = h.majorPlan.remove(0);
                spend(h, HEALTH, PHARMA, part[1]); spend(h, HEALTH, TOWN, part[2]);
            }
            int level = w.fluLevel(d);
            if (level > h.fluSeen && level >= 2 && h.health >= 1) h.stockupDay = d + (int) (u(seed, h.n, d, "stockup-delay") * 4);
            if (level > h.fluSeen || level == 0) h.fluSeen = level;
            if (d == h.stockupDay) {
                double cost = between(60, 150, seed, h.n, d, "stockup");
                if (can(h, cost, 0.3)) { spend(h, HEALTH, PHARMA, cost); event(h, "备药", "流感通报升级，备了 " + f0(cost) + " 元的药", cost); }
            }
            if (d % 7 == h.healthDay && h.health != 0) {
                double amount = new double[]{0, 14, 42}[h.health] * (1 + 0.5 * h.count(ELDER)) * h.thrift * StrictMath.pow(conf, 1.5)
                        * StrictMath.sqrt(Math.max(0.2, h.wage() / 680.0)) * (1 + 0.8 * F);
                if (can(h, amount, 0.5)) spend(h, HEALTH, PHARMA, amount);
            }
        }

        // --- 酒 ---
        private void liquor(Household h, double T, double conf) {
            int adults = h.count(ADULT) + h.count(ELDER);
            if (d % 7 == h.liquorDay && h.drink != 0) {
                double want = new double[]{0, 0.35, 1.3, 2.9}[h.drink] * (0.7 + 0.3 * adults) * festivalMult(d, true) * StrictMath.pow(conf, 1.5) * h.thrift
                        * (T < 5 ? 1.1 : T > 25 ? 0.9 : 1.0);
                if (!can(h, want * PRICE_LIQUOR, 0.25)) want *= 0.4;
                int qty = (int) want + (u(seed, h.n, d, "liquor") < want - (int) want ? 1 : 0);
                if (qty != 0) { spend(h, LIQUOR, AGED, qty * PRICE_LIQUOR, Q_LIQUOR, qty, true); today.signal[S_LIQUOR]++; }
            }
            int x = d % YEAR;
            for (Festival f : FESTIVALS) {
                if (f.gift && x == f.start - 2 - (int) (u(seed, "hh", h.n, "gift-day", f.name) * 8)) {
                    if (u(seed, h.n, d, "gift") < 0.6 * h.thrift) {
                        int qty = 1 + (int) (u(seed, h.n, d, "gift-qty") * 3.5);
                        if (can(h, qty * PRICE_LIQUOR, 0.25)) { spend(h, LIQUOR, AGED, qty * PRICE_LIQUOR, Q_LIQUOR, qty, true); today.signal[S_LIQUOR]++; }
                    }
                }
            }
        }

        // --- AI 订阅 ---
        private void ai(Household h) {
            double H = w.aiHype[d];
            boolean desk = DESK_POSTS.contains(h.post) || h.n <= 9;
            for (Person p : h.persons) {
                if (!ADULT.equals(p.kind)) continue;
                if (p.aiNext >= 0) {
                    if (d == p.aiNext) {
                        double churn = 0.05 + 0.30 * Math.max(0.0, 1 - H) * (h.tech == 2 ? 0.5 : 1.0) + (!can(h, PRICE_AI, 0.25) ? 0.5 : 0.0);
                        if (u(seed, h.n, d, "ai-churn", p.key) < churn) { p.aiNext = -1; event(h, "AI", "退订了 AI 服务", 0); }
                        else p.aiNext = d + 30;
                    }
                    if (p.aiNext >= 0) spend(h, AI, DIGITAL, PRICE_AI / 30, Q_SEAT, 1 / 30.0, true);
                } else {
                    double prob = (0.0008 + 0.010 * aiShare) * new double[]{0.3, 1.0, 2.2}[h.tech] * H * H * (desk ? 1.6 : 1.0);
                    if (u(seed, h.n, d, "ai-join", p.key) < prob && can(h, PRICE_AI, 0.5)) {
                        p.aiNext = d + 30; spend(h, AI, DIGITAL, PRICE_AI / 30, Q_SEAT, 1 / 30.0, true);
                        event(h, "AI", "订了 AI 服务，每月 " + f0(PRICE_AI) + " 元", PRICE_AI);
                    }
                }
            }
        }

        // --- 修房、装修 ---
        private boolean startReno(Household h, String why) {
            double cost = (7000 + 2500 * h.persons.size()) * between(0.8, 1.5, seed, h.n, d, "reno-cost");
            if (h.cash < h.reserve + cost) return false;
            h.renoPlan.clear();
            h.renoPlan.add(new double[]{d, cost * 0.3}); h.renoPlan.add(new double[]{d + 21, cost * 0.4}); h.renoPlan.add(new double[]{d + 42, cost * 0.3});
            h.sinceReno = 0; today.signal[S_RENO]++; today.qty[Q_RENO] += 1;
            event(h, "装修", why + "，装修开工，分三次付共 " + f0(cost) + " 元", cost);
            return true;
        }

        private void house(Household h, double T, double conf) {
            boolean own = !RENT.equals(h.tenure);
            double rate = OLD.equals(h.tenure) ? 1.5 : RENT.equals(h.tenure) ? 0.8 : 0.55;
            if (d > h.leakUntil && u(seed, h.n, d, "leak") < rate * 1.15 / YEAR * (T < -3 ? 4.0 : 1.0)) {
                h.leakUntil = d + 60;
                double cost = OLD.equals(h.tenure) ? 1290.0 : 870.0;
                spend(h, REPAIR, ENG, cost, Q_REPAIR, 1, own);
                event(h, "漏水", (T < -3 ? "严寒冻裂水管" : "家里漏水") + "，抢修 " + f0(cost) + " 元" + (own ? "" : "（房东出）"), own ? cost : 0);
            }
            if (w.storm[d] != 0 && u(seed, h.n, d, "storm") < 0.012 * w.storm[d] * (OLD.equals(h.tenure) ? 2.2 : 1.0)) {
                double cost = between(1400, 4800, seed, h.n, d, "storm-cost") * StrictMath.sqrt(w.storm[d]);
                spend(h, REPAIR, ENG, cost, Q_REPAIR, 1, own);
                event(h, "屋顶坏了", (w.base[d] < 3 ? "大雪" : "大风大雨") + "打坏了屋顶，修 " + f0(cost) + " 元" + (own ? "" : "（房东出）"), own ? cost : 0);
            }
            if (own) {
                h.sinceReno += 1.0 / YEAR;
                if (h.renoPlan.isEmpty()) {
                    double season = 8 <= w.base[d] && w.base[d] <= 22 ? 1.5 : w.base[d] < 3 ? 0.4 : 0.9;
                    double prob = 0.0010 * (h.sinceReno > 7 ? 1.0 : 0.08) * season * StrictMath.pow(conf, 3);
                    if (u(seed, h.n, d, "reno") < prob) startReno(h, "房子多年没弄了");
                }
                while (!h.renoPlan.isEmpty() && h.renoPlan.get(0)[0] <= d) spend(h, REPAIR, ENG, h.renoPlan.remove(0)[1]);
            }
        }

        // --- 喜事、添丁、过寿 ---
        private void family(Household h) {
            int j = h.j, adults = h.count(ADULT);
            if (h.weddingDay < 0 && (j == 2 || j == 6 || j == 7) && (adults == 1 || adults == 3) && u(seed, h.n, d, "engage") < 0.13 / YEAR) {
                h.weddingDay = d + 60;
                event(h, "喜事", "家里订了亲，两个月后办喜事", 0);
                if (!RENT.equals(h.tenure) && h.renoPlan.isEmpty() && u(seed, h.n, d, "wed-reno") < 0.5) startReno(h, "收拾婚房");
            }
            if (d == h.weddingDay) {
                int qty = 40 + (int) (u(seed, h.n, d, "wed-liquor") * 40); double feast = between(3000, 8000, seed, h.n, d, "feast");
                spend(h, LIQUOR, AGED, qty * PRICE_LIQUOR, Q_LIQUOR, qty, true); spend(h, BASIC, TOWN, feast);
                event(h, "喜事", "办喜事：酒席 " + f0(feast) + " 元，买酒 " + qty + " 件", feast + qty * PRICE_LIQUOR);
                h.persons.add(new Person(ADULT, 5));
                Device oldest = null;
                for (Device dev : h.devices) if (HOME.equals(dev.kind) && (oldest == null || dev.age > oldest.age)) oldest = dev;
                if (oldest != null && u(seed, h.n, d, "wed-device") < 0.6) buyDevice(h, oldest, "成家添置", false);
            }
            if (h.babyDay < 0 && h.count(ADULT) >= 2 && h.count(KID) < 2 && (j == 0 || j == 4 || j == 5 || j == 6 || j == 3) && u(seed, h.n, d, "baby") < 0.06 / YEAR) {
                h.babyDay = d; h.fullmoonDay = d + 30; h.newbornUntil = d + 720;
                h.persons.add(new Person(KID, 25));
                event(h, "添丁", "家里添了孩子，以后日常开销多一成多", 0);
            }
            if (d == h.fullmoonDay) {
                int qty = 8 + (int) (u(seed, h.n, d, "moon-liquor") * 9); double feast = between(800, 2000, seed, h.n, d, "moon");
                spend(h, LIQUOR, AGED, qty * PRICE_LIQUOR, Q_LIQUOR, qty, true); spend(h, BASIC, TOWN, feast);
                event(h, "添丁", "办满月酒：酒席 " + f0(feast) + " 元，买酒 " + qty + " 件", feast + qty * PRICE_LIQUOR);
            }
            for (Person p : h.persons) {
                if (ELDER.equals(p.kind) && d % YEAR == p.birthday && u(seed, h.n, d, "birthday", p.key) < 0.5) {
                    int qty = 6 + (int) (u(seed, h.n, d, "bd-liquor", p.key) * 9); double feast = between(500, 1500, seed, h.n, d, "bd", p.key);
                    if (can(h, feast + qty * PRICE_LIQUOR, 0.5)) {
                        spend(h, LIQUOR, AGED, qty * PRICE_LIQUOR, Q_LIQUOR, qty, true); spend(h, BASIC, TOWN, feast);
                        event(h, "过寿", "给老人过寿：酒席 " + f0(feast) + " 元，买酒 " + qty + " 件", feast + qty * PRICE_LIQUOR);
                    }
                }
            }
        }
    }

    // ---------------------------------------------------------------- 给内核用的入口（都是种子和日子的纯函数）

    private static Sim sim;

    private static synchronized Sim upTo(long day) {
        if (sim == null) sim = new Sim(SEED);
        sim.ensure((int) Math.max(0, day));
        return sim;
    }

    private static long cents(double amount) { return Math.round(amount * 100.0); }

    /** 步骤 E：第 n 户是不是有房贷的自有住房户（开局种子定）。 */
    public static synchronized boolean mortgaged(int n) { return upTo(0).hh[n - 1].mortgage; }

    /** 步骤 E：第 n 户每天的住房开销（元；规则层里是常数：账单基数 /7 × 租房 0.34、房贷 0.38、无贷 0.06）。 */
    public static synchronized double dailyHousing(int n) {
        Household h = upTo(0).hh[n - 1];
        return h.bill0 / 7 * (RENT.equals(h.tenure) ? 0.34 : h.mortgage ? 0.38 : 0.06);
    }

    /** 步骤 E：同 {@link #billCents(int, long, double)}；withoutHousing 为真时去掉住房一类（有房贷的户月供直接还银行，不在周账单里）。 */
    public static long billCents(int n, long billDay, double factor, boolean withoutHousing) {
        if (!withoutHousing) return billCents(n, billDay, factor);
        double sum = 0;
        double[] row = adjusted(billBreakdown(n, billDay), factor);
        for (int c = 0; c < CATS; c++) if (c != HOUSING) sum += row[c];
        return Math.max(1, cents(sum));
    }

    /** @param n 户号 @param fromDay 起（含） @param toDay 止（含） @return 这一户这段日子里自己付的各类开销（元），按九类排 */
    public static synchronized double[] breakdown(int n, long fromDay, long toDay) {
        double[] out = new double[CATS];
        if (toDay < 0 || toDay < fromDay) return out;
        Sim s = upTo(toDay);
        for (long d = Math.max(0, fromDay); d <= toDay; d++) {
            double[] row = s.days.get((int) d).self[n - 1];
            for (int c = 0; c < CATS; c++) out[c] += row[c];
        }
        return out;
    }

    /** @param n 户号 @param billDay 账单日 @return 这一户到账单日为止七天里自己付的各类开销（元），按九类排 */
    public static double[] billBreakdown(int n, long billDay) { return breakdown(n, billDay - 6, billDay); }

    /** @param n 户号 @param billDay 账单日 @return 这一户这一周的账单（分）：到账单日为止七天里九类开销的合计 */
    public static long billCents(int n, long billDay) { return billCents(n, billDay, 1.0); }

    /** 同上；factor 是这一户手头宽紧带来的倍数，只作用在每类开销里可买可不买的那一份上。 */
    public static long billCents(int n, long billDay, double factor) {
        double sum = 0;
        for (double v : adjusted(billBreakdown(n, billDay), factor)) sum += v;
        return Math.max(1, cents(sum));
    }

    /** @param byCategory 九类开销 @param factor 手头宽紧的倍数 @return 调整后的九类开销 */
    public static double[] adjusted(double[] byCategory, double factor) {
        double[] out = new double[CATS];
        for (int c = 0; c < CATS; c++) out[c] = byCategory[c] * (1 - OPTIONAL[c] + OPTIONAL[c] * factor);
        return out;
    }

    /**
     * 花钱跟着钱包走：账上的钱和开局时一样多，倍数是 1；多一倍是 1.4；花光了是 0.6。
     * @param cash 这一户账上现在的钱 @param n 户号 @return 可买可不买的那部分开销要乘的倍数
     */
    public static double spendingFactor(java.math.BigDecimal cash, int n) {
        return spendingFactor(cash, 0.0, 1.0, n);
    }

    /**
     * 同上，加上股市的影响（财富效应）：持股折成的“相当于多了（少了）多少现金”先并进账上的钱，算出的倍数再乘全镇的心气。
     * 没有成交时 stockShift 为 0、mood 为 1，结果和只看现金时完全一样。
     * @param cash 这一户账上现在的钱 @param stockShift 持股折成的现金增减（元），见 {@link TownLoop#wealth}
     * @param mood 全镇的心气倍数 @param n 户号 @return 可买可不买的那部分开销要乘的倍数
     */
    public static double spendingFactor(java.math.BigDecimal cash, double stockShift, double mood, int n) {
        double opening = HouseholdMarketOpening.openingCashCents(COUNT)[n - 1] / 100.0;
        return Math.min(1.6, Math.max(0.6, 0.6 + 0.4 * (cash.doubleValue() + stockShift) / opening)) * mood;
    }

    /**
     * 全镇的心气：股价整体比开局参考价每高一成，可买可不买的开销多半成；跌了就少。最多多一成半，最多少一成半。
     * @param index 八只股票按市值加权的价格水平（开局参考价为 1） @return 心气倍数
     */
    public static double moodFactor(double index) {
        return Math.min(1.15, Math.max(0.85, 1 + 0.5 * (index - 1)));
    }

    /**
     * 工资跟着生意走：镇集市账上的钱比开局时每多一成，工资多百分之六；少了就降。最多涨五成，最多降两成半。
     * @param marketCash 镇集市账上现在的钱 @return 工资要乘的倍数
     */
    public static double wageFactor(java.math.BigDecimal marketCash) {
        return Math.min(1.5, Math.max(0.75, 1 + 0.6 * (marketCash.doubleValue() - 300_000.0) / 300_000.0));
    }

    /** @param day 世界日 @return 这一天居民花给各收款方的钱里，可买可不买的那一份（元） */
    public static synchronized double[] payeesOptional(long day) { return upTo(day).days.get((int) day).payeeOptional.clone(); }

    /** @param day 世界日 @return 镇外的景气：1 是平常，公开的 */
    public static synchronized double outsideIndex(long day) { return upTo(0).w.outside[(int) day]; }

    /**
     * 镇外的客商这一天来买多少（元），按收款方排。都跟着镇外的景气走，每年涨一些；
     * 酒跟着节庆走，电子设备在新一代上市后多六成，AI 服务（在线卖到镇外）在 AI 热的时候更多。
     * @param day 世界日 @return 各收款方当天的外来订单金额
     */
    public static synchronized double[] exports(long day) {
        Weather w = upTo(0).w; int d = (int) day;
        double years = d / (double) YEAR;
        double[] out = new double[PAYEES];
        for (int p = 0; p < PAYEES; p++) out[p] = EXPORT_YEAR[p] / YEAR * w.outside[d] * StrictMath.pow(1 + (p == DIGITAL ? ONLINE_GROWTH : EXPORT_GROWTH), years);
        out[AGED] *= festivalMult(d, true) / 1.25;
        if (d >= w.launchDay) out[TECH] *= 1.6;
        out[DIGITAL] *= 0.8 + 0.3 * w.aiHype[d];
        return out;
    }

    /** @param n 户号 @param payDay 发薪日 @return 这一户这一周的工资（分），含到发薪日为止七天里发的年终奖；全职投资者在内核里不发 */
    public static synchronized long wageCents(int n, long payDay) {
        Sim s = upTo(payDay);
        double sum = s.days.get((int) payDay).wage[n - 1];
        for (long d = Math.max(0, payDay - 6); d <= payDay; d++) sum += s.days.get((int) d).bonus[n - 1];
        return Math.max(1, cents(sum));
    }

    /** @param day 世界日 @return 这一天全镇花给各收款方的钱（元），含房东替租户付的修房款 */
    public static synchronized double[] payees(long day) { return upTo(day).days.get((int) day).payee.clone(); }

    /** @param day 世界日 @return 这一天的数量（度电、公斤煤、件酒……） */
    public static synchronized double[] quantities(long day) { return upTo(day).days.get((int) day).qty.clone(); }

    /** @param day 世界日 @return 这一天的苗头（买感冒药的人、买酒的户、装修开工、设备售出、看病的人） */
    public static synchronized int[] signals(long day) { return upTo(day).days.get((int) day).signal.clone(); }

    /** @param day 世界日 @return 当天的气温（摄氏度） */
    public static synchronized double temperature(long day) { return upTo(0).w.temp[(int) day]; }

    /** @param day 世界日 @return 公开的流感通报：0 无、1 提示、2 流行、3 高发 */
    public static synchronized int fluLevel(long day) { return upTo(0).w.fluLevel((int) day); }

    /** @param day 世界日 @return -1 寒潮、1 热浪、0 平常 */
    public static synchronized int wave(long day) { return upTo(0).w.wave[(int) day]; }

    /** @param day 世界日 @return 当天有没有大风大雨大雪 */
    public static synchronized boolean storm(long day) { return upTo(0).w.storm[(int) day] != 0; }

    /** @param key 键 @return 按这个开局的种子取的 [0,1) 的数；给开局时要定下来、但谁也看不到的事用（比如审批哪一轮通过） */
    public static double draw(Object... key) {
        Object[] full = new Object[key.length + 2];
        full[0] = SEED; full[1] = "draw";
        System.arraycopy(key, 0, full, 2, key.length);
        return u(full);
    }

    /** @return 新一代电子产品上市的世界日（这一版按种子定） */
    public static synchronized int launchDay() { return upTo(0).w.launchDay; }

    /** @param n 户号 @param fromDay 起（含） @param toDay 止（含） @return 这一户这段日子里的生活事件 */
    public static synchronized List<Event> events(int n, long fromDay, long toDay) {
        Sim s = upTo(toDay);
        List<Event> out = new ArrayList<>();
        for (Event e : s.events) if (e.household() == n && e.day() >= fromDay && e.day() <= toDay) out.add(e);
        return out;
    }

    /** @param c 类别序号 @return 类别的中文名 */
    public static String categoryName(int c) { return CAT_NAMES[c]; }

    /** 导出若干天的结果，和 Python 版对数用：java … TownLife 天数。每行：日、八个收款方、九个数量、当天病着的人数、AI 席位、减肥人数。 */
    public static void main(String[] args) {
        int days = args.length > 0 ? Integer.parseInt(args[0]) : YEAR;
        Sim s = upTo(days - 1);
        StringBuilder out = new StringBuilder();
        for (int d = 0; d < days; d++) {
            Day day = s.days.get(d);
            out.append(d);
            for (double v : day.payee) out.append(',').append(String.format(java.util.Locale.ROOT, "%.4f", v));
            for (double v : day.qty) out.append(',').append(String.format(java.util.Locale.ROOT, "%.4f", v));
            out.append(',').append(day.sick).append(',').append(day.aiSeats).append(',').append(day.dieting).append('\n');
        }
        System.out.print(out);
        System.err.println("事件 " + s.events.size() + " 件；新一代上市 " + dateLabel(s.w.launchDay));
    }
}
