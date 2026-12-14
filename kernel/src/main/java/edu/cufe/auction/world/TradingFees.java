package edu.cufe.auction.world;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 小镇开局的交易收费：佣金买卖双方各付，印花税只收卖方，都逐笔成交收进交易所的收费账户。
 *
 * <p>收费在成交结算之后、同一批次里扣收。买方挂单时不另外冻结佣金，所以扣收以“账户现金减去在簿买单冻结”为限，
 * 不够的部分免收，保证“买单冻结不超过账户现金”这条不变量始终成立。</p>
 */
public final class TradingFees {
    /** 清单键与冻结版本。 */
    public static final String KEY = "trading-fees", VERSION = "commission-2bp-both-stamp-3bp-seller-v1";
    /** 收费机构的主体标识与它的收款账户。 */
    public static final String OWNER = "town-exchange", ACCOUNT = "EXCHANGE-FEES";
    static final String NAME = "镇证券交易所";
    private static final BigDecimal COMMISSION = new BigDecimal("0.0002"), STAMP = new BigDecimal("0.0003");

    private TradingFees() { }

    /** @param amount 成交金额 @return 一方应付的佣金（四舍五入到分） */
    public static BigDecimal commission(BigDecimal amount) { return amount.multiply(COMMISSION).setScale(2, RoundingMode.HALF_UP); }

    /** @param amount 成交金额 @return 卖方应付的印花税（四舍五入到分） */
    public static BigDecimal stampDuty(BigDecimal amount) { return amount.multiply(STAMP).setScale(2, RoundingMode.HALF_UP); }

    /** 在开局登记里加上交易所这个机构和它的零余额收款账户。 */
    public static OpeningRegistry register(List<CashLedger.OpeningAccount> accounts, OpeningRegistry registry) {
        var parties = new ArrayList<>(registry.parties());
        parties.add(new OpeningRegistry.Party(OWNER, OpeningRegistry.PartyKind.ORGANIZATION, NAME));
        var owners = new ArrayList<>(registry.owners());
        owners.add(new OpeningRegistry.PropertyOwner(OWNER, OpeningRegistry.OwnerKind.ORGANIZATION, OWNER));
        accounts.add(new CashLedger.OpeningAccount(ACCOUNT, OWNER, new BigDecimal("0.00"), "EXP交易所收取的佣金和印花税"));
        return new OpeningRegistry(parties, owners, registry.securities(), registry.allocations());
    }

    /**
     * 对本批次新产生的成交逐笔收费。
     * @param accounts 成交结算后的候选现金账户 @param before 本批次之前的交易状态 @param after 本批次之后的交易状态
     * @return 扣收之后的候选现金账户；没有新成交时原样返回
     */
    static Map<String, CashLedger.CashAccount> charge(Map<String, CashLedger.CashAccount> accounts,
                                                      WorldExchange.State before, WorldExchange.State after) {
        if (after.nextTradeId() == before.nextTradeId() || !accounts.containsKey(ACCOUNT)) return accounts;
        var result = accounts;
        for (var trade : after.trades()) {
            if (trade.tradeId() < before.nextTradeId()) continue;
            BigDecimal commission = commission(trade.amount());
            result = collect(result, after, trade.buyAccountId(), commission);
            result = collect(result, after, trade.sellAccountId(), commission.add(stampDuty(trade.amount())));
        }
        return result;
    }

    private static Map<String, CashLedger.CashAccount> collect(Map<String, CashLedger.CashAccount> accounts,
                                                               WorldExchange.State exchange, String payer, BigDecimal fee) {
        var account = accounts.get(payer);
        if (account == null || ACCOUNT.equals(payer)) return accounts;
        BigDecimal payable = fee.min(account.cash().subtract(WorldExchange.frozenCash(exchange, payer)));
        if (payable.signum() <= 0) return accounts;
        var paid = CashLedger.computeTransfer(accounts, account.ownerId(), payer, ACCOUNT, payable);
        return paid.accepted() ? paid.accounts() : accounts;
    }

    static void describe(ObjectNode sessions) {
        sessions.putObject("tradingFees").put("commission", "成交金额的0.02%，买卖双方各付").put("stampDuty", "成交金额的0.03%，只由卖方付")
                .put("treatment", "逐笔成交后从本人账户扣收，收款方是镇证券交易所。挂单和撤单不收费。按成交金额四舍五入到分。");
    }
}
