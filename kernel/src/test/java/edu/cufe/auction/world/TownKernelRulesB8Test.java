package edu.cufe.auction.world;

import com.fasterxml.jackson.databind.ObjectMapper;
import edu.cufe.auction.world.CashLedger.CashAccount;
import edu.cufe.auction.world.ManufacturingTemplateModel.Accounts;
import edu.cufe.auction.world.ManufacturingTemplateModel.CustomerSpec;
import edu.cufe.auction.world.ManufacturingTemplateModel.MaterialQuote;
import edu.cufe.auction.world.ManufacturingTemplateModel.Outcome;
import edu.cufe.auction.world.ManufacturingTemplateModel.ProductSpec;
import edu.cufe.auction.world.ManufacturingTemplateModel.State;
import edu.cufe.auction.world.ManufacturingTemplateModel.TemplateSpec;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

/** 第八批：客户只买指定产品（等创新药的病人只买创新药）；旧写法写出的 JSON 不变。 */
class TownKernelRulesB8Test {
    private static final long DAY = ManufacturingTemplateModel.DAY_MILLIS;
    private static final long P = ManufacturingTemplateModel.PERIOD_MILLIS;
    private static final String CO = "co";

    @Test
    void customerRestrictedToOneProduct() {
        State s = ManufacturingTemplateModel.open(spec("P2"), accounts(), cash());
        Outcome wrong = ManufacturingTemplateModel.signContract(s, 13 * DAY, CO, "c1", "c1", "CUS", "P1", 1, 5,
                m("50.00"), 14 * DAY, 30 * DAY, cash());
        assertEquals(ManufacturingTemplateModel.CUSTOMER_PRODUCT_MISMATCH, wrong.reason());
        Outcome right = ManufacturingTemplateModel.signContract(s, 13 * DAY, CO, "c2", "c2", "CUS", "P2", 1, 5,
                m("50.00"), 14 * DAY, 30 * DAY, cash());
        assertEquals("SIGNED", right.reason());
        Outcome other = ManufacturingTemplateModel.signContract(s, 13 * DAY, CO, "c3", "c3", "CUS2", "P1", 1, 5,
                m("50.00"), 14 * DAY, 30 * DAY, cash());
        assertEquals("SIGNED", other.reason());
    }

    @Test
    void oldFourArgumentCustomerWritesSameJson() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        String json = mapper.writeValueAsString(new CustomerSpec("CUS", 10, null, m("100.00")));
        assertFalse(json.contains("onlyProductId"), json);
        assertEquals(new CustomerSpec("CUS", 10, null, m("100.00")),
                mapper.readValue(json, CustomerSpec.class));
    }

    private static TemplateSpec spec(String only) {
        return new TemplateSpec("b8",
                List.of(new ProductSpec("P1", 1, Map.of("M1", 1L), m("0.00"), 10 * DAY, false),
                        new ProductSpec("P2", 1, Map.of("M1", 1L), m("0.00"), 10 * DAY, false)),
                List.of(new CustomerSpec("CUS", 100, null, m("5000.00"), only),
                        new CustomerSpec("CUS2", 100, null, m("5000.00"))),
                List.of(new MaterialQuote("M1", "SUP", 0, 0, 30 * P, m("1.00"), Long.MAX_VALUE)),
                List.of(),
                100, m("130.00"), m("250.00"), m("100.00"), m("0.00"), 0L, 0L,
                m("0.25"), 15 * DAY);
    }

    private static BigDecimal m(String v) {
        return new BigDecimal(v).setScale(2, java.math.RoundingMode.HALF_UP);
    }

    private static Map<String, CashAccount> cash() {
        Map<String, CashAccount> cash = new LinkedHashMap<>();
        cash.put("CO", new CashAccount(CO, m("50000.00"), "EXP"));
        cash.put("OPS", new CashAccount("ops", m("5000.00"), "EXP"));
        cash.put("CERT", new CashAccount("certifier", m("0.00"), "EXP"));
        cash.put("CON", new CashAccount("contractor", m("0.00"), "EXP"));
        cash.put("BUY", new CashAccount("buyer", m("0.00"), "EXP"));
        cash.put("CUS", new CashAccount("customer", m("100000.00"), "EXP"));
        cash.put("CUS2", new CashAccount("customer2", m("50000.00"), "EXP"));
        cash.put("SUP", new CashAccount("supplier", m("0.00"), "EXP"));
        return cash;
    }

    private static Accounts accounts() {
        return new Accounts(CO, "CO", "OPS", "CERT", "CON", "BUY",
                Map.of("CUS", "CUS", "CUS2", "CUS2"), Map.of("SUP", "SUP"));
    }
}
