package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Request to cast or update the caller's vote in a WFL session. */
public record WhatsForLunchSessionVoteRequest(@NotBlank @Size(max = 200) String restaurantId) {}
