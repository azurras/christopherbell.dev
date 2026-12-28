package dev.christopherbell.survive;

import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.cookie;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.api.LoginTokensFixture;
import dev.christopherbell.configuration.ApplicationClockConfiguration;
import dev.christopherbell.configuration.security.BrowserAuthenticationCookies;
import dev.christopherbell.configuration.security.SecurityConfig;
import dev.christopherbell.configuration.security.browser.BrowserSessionService;
import dev.christopherbell.configuration.security.browser.InteractiveBrowserRequest;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.permission.PermissionService;
import jakarta.servlet.http.Cookie;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(SurviveController.class)
@Import({SurviveService.class, SecurityConfig.class, ApplicationClockConfiguration.class,
    LoginTokensFixture.TestConfigurationWithLoginTokens.class, BrowserAuthenticationCookies.class,
    InteractiveBrowserRequest.class, ControllerExceptionHandler.class})
// Production terminates TLS at the proxy, so requests reach the application as plain HTTP.
@TestPropertySource(properties = "app.browser-security.authentication-cookie-secure=true")
class SurviveControllerTest {
  @org.springframework.boot.test.context.TestConfiguration
  static class Storage {
    @org.springframework.context.annotation.Bean
    dev.christopherbell.survive.persistence.SurviveWorldRepository worlds() {
      return new InMemorySurviveWorldRepository();
    }
  }
  @Autowired private MockMvc mvc;
  @Autowired private org.springframework.web.context.WebApplicationContext context;

  @org.junit.jupiter.api.BeforeEach
  void useTheSecurityChainWithoutRegisteringItsFilterBeansTwice() {
    mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup(context)
        .apply(org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity()).build();
  }
  @MockitoBean(name = "permissionService") private PermissionService permissionService;
  @MockitoBean private AccountRepository accounts;
  @MockitoBean private BrowserSessionService browserSessions;

  @Test
  @org.springframework.test.annotation.DirtiesContext(methodMode = org.springframework.test.annotation.DirtiesContext.MethodMode.AFTER_METHOD)
  void tradeEndpointsRequireCsrfAndPrivateSurvivorOwnership() throws Exception {
    var recipient = UUID.randomUUID();
    String offer = """
        {"recipientId":"%s","offered":"WOOD","offeredQuantity":1,"requested":"FOOD","requestedQuantity":1,"revision":0}
        """.formatted(recipient);
    String reply = """
        {"offerId":"%s","accept":true,"revision":0}
        """.formatted(recipient);
    mvc.perform(post("/api/survive/v1/trades").contentType("application/json").content(offer))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/survive/v1/trades").with(csrf()).contentType("application/json").content(offer))
        .andExpect(status().isNotFound());
    mvc.perform(post("/api/survive/v1/trades/reply").with(csrf()).contentType("application/json").content(reply))
        .andExpect(status().isNotFound());
    mvc.perform(post("/api/survive/v1/trades").with(csrf()).contentType("application/json")
        .content(offer.replace("\"offeredQuantity\":1", "\"offeredQuantity\":31")))
        .andExpect(status().isBadRequest());
  }

  @Test
  @org.springframework.test.annotation.DirtiesContext(methodMode = org.springframework.test.annotation.DirtiesContext.MethodMode.AFTER_METHOD)
  void publicMovementNeedsCsrfAndAnOwnerAndRejectsMalformedCoordinates() throws Exception {
    String body = "{\"x\":0,\"z\":0,\"heading\":0,\"sequence\":0}";
    mvc.perform(post("/api/survive/v1/movement").contentType("application/json").content(body))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/survive/v1/movement").with(csrf()).contentType("application/json").content(body))
        .andExpect(status().isNotFound());
    var joined = mvc.perform(post("/api/survive/v1/game").with(csrf()).contentType("application/json")
        .content("{\"name\":\"Walker\"}")).andExpect(status().isOk()).andReturn();
    var survivor = joined.getResponse().getCookie(SurviveController.COOKIE_NAME);
    mvc.perform(post("/api/survive/v1/movement").cookie(survivor).with(csrf())
        .contentType("application/json").content(body)).andExpect(status().isOk())
        .andExpect(header().string("Cache-Control", "no-store"))
        .andExpect(jsonPath("self.name").value("Walker"))
        .andExpect(jsonPath("self.token").doesNotExist()).andExpect(jsonPath("self.accountId").doesNotExist());
    for (String invalid : new String[] {"{\"x\":90,\"z\":0,\"heading\":0,\"sequence\":1}",
        "{\"x\":0,\"z\":0,\"heading\":0,\"sequence\":-1}", "{}"}) {
      mvc.perform(post("/api/survive/v1/movement").cookie(survivor).with(csrf())
          .contentType("application/json").content(invalid)).andExpect(status().isBadRequest());
    }
  }

  @Test
  void accountSurvivorResumesWithoutGuestCookieAndRepeatedJoinCannotReplaceIt() throws Exception {
    var account = dev.christopherbell.account.model.Account.builder().id("saved-owner")
        .role(dev.christopherbell.account.model.Role.USER).status(dev.christopherbell.account.model.AccountStatus.ACTIVE)
        .permissions(Set.of()).build();
    org.mockito.Mockito.when(accounts.findById("saved-owner")).thenReturn(Optional.of(account));
    String credential = "Bearer " + LoginTokensFixture.localDevelopmentLoginTokens().issueFor(account);
    var joined = mvc.perform(post("/api/survive/v1/game").header("Authorization", credential).with(csrf())
        .contentType("application/json").content("{\"name\":\"Saved survivor\"}"))
        .andExpect(status().isOk()).andReturn();
    org.mockito.Mockito.verify(accounts).findById("saved-owner");
    org.junit.jupiter.api.Assertions.assertTrue(joined.getResponse().getContentAsString().contains("\"saved\":true"));
    var json = new com.fasterxml.jackson.databind.ObjectMapper().readTree(joined.getResponse().getContentAsString());
    mvc.perform(get("/api/survive/v1/game").header("Authorization", credential))
        .andExpect(status().isOk()).andExpect(jsonPath("$.survivorId").value(json.get("survivorId").asText()))
        .andExpect(jsonPath("$.saved").value(true));
    mvc.perform(post("/api/survive/v1/game").header("Authorization", credential).with(csrf())
        .contentType("application/json").content("{\"name\":\"Replacement attempt\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("Saved survivor"));
  }

  @Test
  void publicPartyCommandsStillNeedCsrfAndAnOwner() throws Exception {
    String invite = "{\"command\":\"INVITE\",\"targetId\":\"00000000-0000-0000-0000-000000000001\"}";
    mvc.perform(post("/api/survive/v1/party").contentType("application/json").content(invite))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/survive/v1/party").with(csrf()).contentType("application/json").content(invite))
        .andExpect(status().isNotFound());
    mvc.perform(post("/api/survive/v1/party").with(csrf()).contentType("application/json")
        .content("{\"command\":\"INVITE\",\"targetId\":\"invalid\"}"))
        .andExpect(status().isBadRequest());
  }

  @Test
  void anonymousGiftsKeepCsrfAndValidateTheRequestBeforeMutation() throws Exception {
    String gift = "{\"recipientId\":\"missing\",\"resource\":\"WOOD\",\"quantity\":1,\"revision\":0}";
    mvc.perform(post("/api/survive/v1/gifts").contentType("application/json").content(gift))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/survive/v1/gifts").with(csrf()).contentType("application/json").content(gift))
        .andExpect(status().isNotFound());
    for (var body : new String[] {"{}", gift.replace("WOOD", "IRON"),
        gift.replace("\"quantity\":1", "\"quantity\":0"), gift.replace("\"quantity\":1", "\"quantity\":11"),
        gift.replace("\"revision\":0", "\"revision\":-1")}) {
      mvc.perform(post("/api/survive/v1/gifts").with(csrf()).contentType("application/json").content(body))
          .andExpect(status().isBadRequest());
    }
  }

  @Test
  void anonymousJoinNeedsCsrfAndUsesPrivateCookieWithoutExposingToken() throws Exception {
    mvc.perform(get("/api/survive/v1/game"))
        .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"))
        .andExpect(cookie().secure("XSRF-TOKEN", true)).andExpect(cookie().httpOnly("XSRF-TOKEN", false));
    mvc.perform(post("/api/survive/v1/game").contentType("application/json")
        .content("{\"name\":\"Chris\"}"))
        .andExpect(status().isForbidden());
    var joined = mvc.perform(post("/api/survive/v1/game").with(csrf())
        .contentType("application/json").content("{\"name\":\"Chris\"}"))
        .andExpect(status().isOk())
        .andExpect(header().string("Cache-Control", "no-store"))
        .andExpect(header().string("Set-Cookie", allOf(containsString("HttpOnly"),
            containsString("Secure"), containsString("SameSite=Strict"), containsString("Path=/api/survive/v1"))))
        .andExpect(jsonPath("$.health").value(10))
        .andExpect(jsonPath("$.stats.harvests").value(0))
        .andExpect(jsonPath("$.leaderboard[0].rank").value(1))
        .andExpect(jsonPath("$.leaderboard[0].name").value("Chris"))
        .andExpect(jsonPath("$.leaderboard[0].accountId").doesNotExist())
        .andExpect(jsonPath("$.leaderboard[0].token").doesNotExist())
        .andExpect(jsonPath("$.token").doesNotExist()).andReturn();
    var cookie = joined.getResponse().getCookie(SurviveController.COOKIE_NAME);
    mvc.perform(get("/api/survive/v1/game").cookie(cookie))
        .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("Chris"));
    mvc.perform(post("/api/survive/v1/actions").cookie(cookie).with(csrf())
        .contentType("application/json").content("{\"action\":\"GATHER\",\"revision\":0}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(1));
    mvc.perform(post("/api/survive/v1/actions").cookie(cookie).with(csrf())
        .contentType("application/json").content("{\"action\":\"GATHER\",\"revision\":0}"))
        .andExpect(status().isConflict());
  }

  @Test
  void malformedAndUnavailableActionsCannotChangeState() throws Exception {
    for (var body : new String[] {"{}", "{\"action\":\"CHEAT\",\"revision\":0}",
        "{\"action\":\"GATHER\",\"revision\":-1}", "{\"action\":\"GATHER\"}"}) {
      mvc.perform(post("/api/survive/v1/actions").with(csrf())
          .contentType("application/json").content(body)).andExpect(status().isBadRequest());
    }
    mvc.perform(post("/api/survive/v1/actions").with(csrf())
        .cookie(new Cookie(SurviveController.COOKIE_NAME, "invented"))
        .contentType("application/json").content("{\"action\":\"GATHER\",\"revision\":0}"))
        .andExpect(status().isNotFound());
    mvc.perform(post("/api/survive/v1/game").with(csrf())
        .contentType("application/json").content("{\"name\":\"\"}"))
        .andExpect(status().isBadRequest());
  }
}
