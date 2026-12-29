package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Request to favorite or unfavorite a restaurant without putting provider ids in the URL path. */
public record RestaurantFavoriteRequest(@NotBlank @Size(max = 200) String restaurantId) {}
