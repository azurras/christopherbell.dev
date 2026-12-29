package dev.christopherbell.canesboxtracker.model;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;

/**
 * Admin-entered Box Combo price from a manually checked source.
 *
 * @param metroName configured metro receiving the verified price
 * @param price pre-tax Box Combo menu price
 * @param sourceUrl evidence URL used for verification
 * @param note review note describing the evidence
 */
public record CanesBoxManualPriceRequest(
    @NotBlank @Size(max = 100) String metroName,
    @NotNull @DecimalMin("0.01") @DecimalMax("1000.00") BigDecimal price,
    @NotBlank @Size(max = 500) String sourceUrl,
    @Size(max = 500) String note
) {}
