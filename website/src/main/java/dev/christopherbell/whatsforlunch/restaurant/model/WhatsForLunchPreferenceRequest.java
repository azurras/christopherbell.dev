package dev.christopherbell.whatsforlunch.restaurant.model;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * Request body for saving What's For Lunch cuisine filters.
 *
 * @param cuisines normalized cuisine labels the user wants to include
 * @param radiusMiles the user's preferred nearby search radius
 */
public record WhatsForLunchPreferenceRequest(
    @Size(max = 50) List<@NotBlank @Size(max = 60) String> cuisines,
    @Min(1) @Max(100) Integer radiusMiles
) {
}
