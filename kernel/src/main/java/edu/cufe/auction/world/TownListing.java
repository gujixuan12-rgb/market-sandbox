package edu.cufe.auction.world;

// 步骤E新增
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 步骤 E（上市价）：新小镇开局（{@link RunManifest#TOWN_LOOP_LISTING_V8_RUN_ID}）的合股和上市参考价。
 *
 * <ul>
 *   <li><b>20 股并 1 股</b>：开局登记里每只证券的发行股数、每个持股账户的开局持股都除以 20（每家 10 万股 → 5000 股）。
 *       旧开局的持股全是 20 的倍数，没有零头，所以不用补任何现金，全镇现金一分不动；万一出现不是 20 倍数的持股，直接报错不开局。
 *       每股开局成本和开局参考价不变（10.00 元，银行 15.00 元），只是开市前的占位价。</li>
 *   <li><b>上市参考价 = 第一期报告的每股净资产，不打折</b>：开市那天零点以前已经公布的第一期公开财报
 *       （{@code company-statement:公司:1}，取开市前最后一版）里的权益合计 ÷ 合股后的股数，四舍五入到分，最低 0.01 元。
 *       各行业报表的写法不同：水电、资源、酒业、数智写“资产=… 负债=… 权益=…”；制造（澄曜、循证）和银行写“A=… L=… E=…”；
 *       工程公司（栖构）原来的报表没有合计，新开局里在报表末尾补了一行“资产=… 负债=… 权益=…”（见 WorldRuntime）。
 *       都取正文里最后一处合计行的权益。开市前没公布第一期报告、或报表里读不出权益的公司，沿用开局参考价，并写明原因。</li>
 * </ul>
 */
public final class TownListing {
    /** 合股比例。 */
    public static final int CONSOLIDATION = 20;
    /** 清单键与冻结版本。 */
    public static final String SHARES_KEY = "town-share-consolidation", SHARES_VERSION = "20-to-1-opening-v1",
            KEY = "town-listing-reference", VERSION = "period-1-book-value-v1";
    private static final BigDecimal TICK = new BigDecimal("0.01");
    private static final Pattern CHINESE = Pattern.compile("资产=(-?\\d+(?:\\.\\d+)?) 负债=(-?\\d+(?:\\.\\d+)?) 权益=(-?\\d+(?:\\.\\d+)?)");
    private static final Pattern LATIN = Pattern.compile("(?m)^A=(-?\\d+(?:\\.\\d+)?) L=(-?\\d+(?:\\.\\d+)?) E=(-?\\d+(?:\\.\\d+)?)");

    private TownListing() { }

    /**
     * 开局 20 股并 1 股。
     * @param registry 原开局登记 @return 发行股数和每笔开局持股都除以 20 的登记
     * @throws IllegalStateException 有发行股数或开局持股不是 20 的倍数
     */
    public static OpeningRegistry consolidate(OpeningRegistry registry) {
        List<OpeningRegistry.Security> securities = new ArrayList<>();
        for (var s : registry.securities()) {
            if (s.issuedShares() % CONSOLIDATION != 0) throw new IllegalStateException("发行股数不是 20 的倍数，不能合股：" + s.symbol() + " " + s.issuedShares());
            securities.add(new OpeningRegistry.Security(s.symbol(), s.issuerOrganizationId(), s.issuedShares() / CONSOLIDATION,
                    s.initialReferencePrice(), s.unquotedAllocationCost()));
        }
        List<OpeningRegistry.ShareAllocation> allocations = new ArrayList<>();
        for (var a : registry.allocations()) {
            if (a.quantity() % CONSOLIDATION != 0)
                throw new IllegalStateException("开局持股不是 20 的倍数，合股会有零头：" + a.accountId() + " " + a.symbol() + " " + a.quantity());
            allocations.add(new OpeningRegistry.ShareAllocation(a.accountId(), a.symbol(), a.quantity() / CONSOLIDATION, a.costPrice(), a.classification()));
        }
        return new OpeningRegistry(registry.parties(), registry.owners(), securities, allocations);
    }

    /**
     * 一只证券的上市参考价。
     * @param symbol 证券代码 @param price 上市参考价 @param bookValue 是否按第一期每股净资产定（否则沿用开局参考价）
     * @param note 依据（中文），沿用开局参考价时写明原因
     */
    public record Reference(String symbol, BigDecimal price, boolean bookValue, String note) { }

    /** @param company 发行公司 @return 第一期公开财报的资料标识 */
    public static String statementDocId(String company) { return "company-statement:" + company + ":1"; }

    /**
     * 按开市前已公布的第一期报告算各只证券的上市参考价。
     * @param registry 开局登记（合股后的股数） @param documents 资料库里的全部资料
     * @param listingAt 交易所第一次开市那天的零点；只认这之前发布的版本 @param unlisted 不上市的证券
     * @return 证券代码 → 上市参考价（不含不上市的）
     */
    public static Map<String, Reference> references(OpeningRegistry registry, Collection<InformationModel.Document> documents,
                                                    long listingAt, Collection<String> unlisted) {
        Map<String, InformationModel.Document> byId = new TreeMap<>();
        for (var doc : documents) if (doc.docId().startsWith("company-statement:") && doc.docId().endsWith(":1")) byId.put(doc.docId(), doc);
        Map<String, Reference> out = new TreeMap<>();
        for (var security : registry.securities()) {
            if (unlisted.contains(security.symbol())) continue;
            BigDecimal opening = security.initialReferencePrice();
            var doc = byId.get(statementDocId(security.issuerOrganizationId()));
            InformationModel.DocumentVersion latest = null;
            if (doc != null) for (var v : doc.versions()) if (v.publishedAt() < listingAt) latest = v;
            if (latest == null) {
                out.put(security.symbol(), new Reference(security.symbol(), opening, false, "开市前没有公布第一期报告，沿用开局参考价"));
                continue;
            }
            BigDecimal equity = equityOf(latest.body());
            if (equity == null) {
                out.put(security.symbol(), new Reference(security.symbol(), opening, false, "第一期报告（第 " + latest.version() + " 版）里读不出权益合计，沿用开局参考价"));
                continue;
            }
            BigDecimal price = equity.divide(BigDecimal.valueOf(security.issuedShares()), 2, RoundingMode.HALF_UP);
            if (price.compareTo(TICK) < 0) price = TICK;
            out.put(security.symbol(), new Reference(security.symbol(), price, true,
                    (equity.signum() <= 0 ? "！！第一期权益不为正，按最低价 0.01 上市；" : "")
                    + "第一期报告（第 " + latest.version() + " 版）权益 " + equity.setScale(2, RoundingMode.HALF_UP).toPlainString()
                            + " 元 ÷ " + security.issuedShares() + " 股"));
        }
        return out;
    }

    /**
     * 从期末报表正文里读权益合计：取正文里最后一处“资产=… 负债=… 权益=…”或行首“A=… L=… E=…”。
     * @param body 报表正文 @return 权益；读不出时为 null
     */
    public static BigDecimal equityOf(String body) {
        if (body == null) return null;
        BigDecimal found = null; int at = -1;
        for (Pattern p : List.of(CHINESE, LATIN)) {
            Matcher m = p.matcher(body);
            while (m.find()) if (m.start() > at) { at = m.start(); found = new BigDecimal(m.group(3)); }
        }
        return found;
    }

    /** 新开局页面里按 10 万股、100 股一手或开局参考价写的说法，换成合股后的说法（只换文字，不动数字）。 */
    private static final List<String[]> WORDING = List.of(
            new String[]{"单笔一两百股到几百股", "单笔几股到几十股（每家公司合股后共 5000 股）"},
            new String[]{"从未成交用开局估值", "从未成交用上市参考价（第一期报告每股净资产）"},
            new String[]{"比开局多买的按开局参考价算回来", "比开局多买的按上市参考价算回来"},
            new String[]{"开局参考价", "上市参考价"});

    /** @param root 一份人物页面（就地改写字符串） */
    public static void reword(com.fasterxml.jackson.databind.JsonNode root) {
        if (root instanceof com.fasterxml.jackson.databind.node.ObjectNode object) {
            var names = new ArrayList<String>();
            object.fieldNames().forEachRemaining(names::add);
            for (String name : names) {
                var value = object.get(name);
                if (value.isTextual()) { String text = reworded(value.textValue()); if (!text.equals(value.textValue())) object.put(name, text); }
                else reword(value);
            }
        } else if (root instanceof com.fasterxml.jackson.databind.node.ArrayNode array) {
            for (int i = 0; i < array.size(); i++) {
                var value = array.get(i);
                if (value.isTextual()) { String text = reworded(value.textValue()); if (!text.equals(value.textValue())) array.set(i, text); }
                else reword(value);
            }
        }
    }

    static String reworded(String text) {
        for (String[] pair : WORDING) if (text.contains(pair[0])) text = text.replace(pair[0], pair[1]);
        return text;
    }

    /**
     * 把登记里的参考价（和开局成本，二者必须相等）换成上市参考价；只用来定价，持股和身份不变。
     * @param registry 开局登记 @param references 上市参考价 @return 定价用的登记
     */
    public static OpeningRegistry repriced(OpeningRegistry registry, Map<String, Reference> references) {
        List<OpeningRegistry.Security> securities = new ArrayList<>();
        for (var s : registry.securities()) {
            var r = references.get(s.symbol());
            securities.add(r == null || s.initialReferencePrice() == null ? s
                    : new OpeningRegistry.Security(s.symbol(), s.issuerOrganizationId(), s.issuedShares(), r.price(), s.unquotedAllocationCost()));
        }
        List<OpeningRegistry.ShareAllocation> allocations = new ArrayList<>();
        for (var a : registry.allocations()) {
            var r = references.get(a.symbol());
            allocations.add(r == null || registry.security(a.symbol()).initialReferencePrice() == null ? a
                    : new OpeningRegistry.ShareAllocation(a.accountId(), a.symbol(), a.quantity(), r.price(), a.classification()));
        }
        return new OpeningRegistry(registry.parties(), registry.owners(), securities, allocations);
    }
}
