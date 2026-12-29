package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import lombok.Builder;

/**
 * A request to update a restaurant.
 *
 * @param id          the unique identifier of the restaurant
 * @param name        the name of the restaurant
 * @param address     the address of the restaurant
 * @param phoneNumber the phone number of the restaurant
 * @param website     the website of the restaurant
 */
@Builder
public record RestaurantUpdateRequest(
    @Size(max = 100) String id,
    @Size(max = 200) String name,
    @Valid Address address,
    @Size(max = 50) String phoneNumber,
    @Size(max = 500) String website
) {}
