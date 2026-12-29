package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

/** Host request to replace the three restaurants shown in a shared WFL session. */
public record WhatsForLunchSessionRestaurantsRequest(
    @NotEmpty @Size(max = 10) List<@NotBlank @Size(max = 200) String> restaurantIds,
    @Min(0) long expectedRevision
) {
  /** Compatibility constructor for callers whose session is still at revision zero. */
  public WhatsForLunchSessionRestaurantsRequest(List<String> restaurantIds) {
    this(restaurantIds, 0);
  }
}
