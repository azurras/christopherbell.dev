package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * Request to create a new restaurant.
 */
@AllArgsConstructor
@Builder
@Data
@NoArgsConstructor
public class RestaurantCreateRequest {
  @Valid private Address address;
  @NotBlank @Size(max = 200) private String name;
  @Size(max = 50) private String phoneNumber;
  @Size(max = 500) private String website;
}
