package dev.christopherbell.account.trust;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.account.trust.model.AccountTrustDetail;
import dev.christopherbell.account.trust.model.AccountTrustType;
import dev.christopherbell.configuration.security.ControllerSliceSecurityTestConfig;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.permission.PermissionService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AccountTrustController.class)
@Import({ControllerExceptionHandler.class, ControllerSliceSecurityTestConfig.class})
class AccountTrustControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean private PermissionService permissionService;
  @MockitoBean private AccountTrustService accountTrustService;

  @Test
  @DisplayName("Set trust: valid type returns 200")
  @WithMockUser(authorities = {"USER"})
  void setTrust_whenValid_returns200() throws Exception {
    when(accountTrustService.setTrust("alex", AccountTrustType.MUTE))
        .thenReturn(AccountTrustDetail.builder()
            .targetUsername("alex")
            .type(AccountTrustType.MUTE)
            .build());

    mockMvc.perform(put("/api/accounts/2026-06-02/trust/{username}", "alex")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"type\":\"MUTE\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.type").value("MUTE"));

    verify(accountTrustService).setTrust("alex", AccountTrustType.MUTE);
  }

  @Test
  @DisplayName("Set trust: missing type returns 400 before service")
  @WithMockUser(authorities = {"USER"})
  void setTrust_whenTypeMissing_returns400WithoutServiceCall() throws Exception {
    mockMvc.perform(put("/api/accounts/2026-06-02/trust/{username}", "alex")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.success").value(false));

    verifyNoInteractions(accountTrustService);
  }
}
