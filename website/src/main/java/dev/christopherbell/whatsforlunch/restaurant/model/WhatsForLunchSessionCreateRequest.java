package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

/** Request to create a shared WFL voting session from the current three picks. */
public record WhatsForLunchSessionCreateRequest(
    @NotEmpty @Size(max = 10) List<@NotBlank @Size(max = 200) String> restaurantIds,
    @Size(max = 50) List<@Size(max = 60) String> invitedUsernames
) {}
