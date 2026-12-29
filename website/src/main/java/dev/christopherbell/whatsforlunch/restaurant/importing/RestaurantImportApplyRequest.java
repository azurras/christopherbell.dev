package dev.christopherbell.whatsforlunch.restaurant.importing;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Confirms application of a previously reviewed import preview. */
public record RestaurantImportApplyRequest(@NotBlank @Size(max = 200) String token) {}
