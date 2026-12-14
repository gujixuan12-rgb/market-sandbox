package edu.cufe.auction.world;

import edu.cufe.auction.world.composed.TownCompanies;

import java.math.BigDecimal;
import java.util.Map;

/**
 * 第九批：小镇开局（镇内循环）里六家经营公司按董事会流程现金分红。
 *
 * <p>只在清单 {@link TownLoop#KEY} 为 {@link TownLoop#VERSION}（demand-rules-v7-dividends）且已启用工程发行人分红决定的档案开启；
 * 旧档、非小镇档、第八批及以前的小镇档一律为否，行为与写出的 JSON 不变。工程 eng-a 的分红路径不经过这里。</p>
 *
 * <p>约束：分红总额不超过可分配利润（模型累计利润 + 金融收益 − 已宣告分红）；授权时公司经营现金户的可转出现金
 * 减去本次总额不得低于开局经营现金的一半；付款日距授权不超过 30 天。银行（north）不在其内。</p>
 */
final class TownDividends {
    /** 六家公司 → 经营现金户。 */
    static final Map<String, String> CASH_ACCOUNTS = Map.of("hydro", "HY-CASH", "mfg-tech", "MFG-TECH-CASH",
            "mfg-versa", "MFG-VERSA-CASH", "aged-company", "aged-company-cash", "resources", "RES-CASH",
            "digital-company", "digital-company-cash");
    /** 六家公司证券 → 创始人证券账户（开局各 40000 股 FLOAT）；创始人股不参与分红。 */
    static final Map<String, String> FOUNDER_ACCOUNTS = Map.of("HY1", "HY-FOUNDER", "MT1", "MFG-TECH-FOUNDER-SEC",
            "MV1", "MFG-VERSA-FOUNDER-SEC", "AGED", "AGED-FOUNDER", "RESOURCE", "RES-FOUNDER", "DIGITAL", "DIGITAL-FOUNDER");
    /** 付款日距授权最多 30 天。 */
    static final long MAX_PAY_DELAY_MILLIS = 30L * 86_400_000L;
    /** 拒绝原因。 */
    static final String EXCEEDS_PROFIT = "EXCEEDS_DISTRIBUTABLE_PROFIT", CASH_FLOOR = "BELOW_CASH_FLOOR",
            PAY_TOO_LATE = "PAY_DATE_TOO_FAR", NO_AMENDMENT = "AMENDMENTS_NOT_ENABLED";

    private TownDividends() { }

    /** @return 这份档案是否开启六家公司分红 */
    static boolean enabled(RunManifest manifest) {
        return manifest != null && RunManifest.usesTownLoop(manifest.policyRunId())
                && TownLoop.VERSION.equals(manifest.dataVersions().get(TownLoop.KEY))
                && EngineeringIssuerDividend.decisions(manifest);
    }

    /** @return 该公司是否是开启分红的六家之一 */
    static boolean company(RunManifest manifest, String companyPartyId) {
        return companyPartyId != null && CASH_ACCOUNTS.containsKey(companyPartyId) && enabled(manifest);
    }

    /** @return 公司经营现金户的下限（开局经营现金的一半） */
    static BigDecimal cashFloor(String companyPartyId) {
        return TownCompanies.dividendCashFloor(CASH_ACCOUNTS.get(companyPartyId));
    }
}
