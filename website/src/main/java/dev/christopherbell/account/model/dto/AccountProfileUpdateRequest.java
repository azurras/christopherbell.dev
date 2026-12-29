package dev.christopherbell.account.model.dto;

import jakarta.validation.constraints.Size;

/**
 * Full-replacement update payload for a member's public profile metadata.
 * Null or blank fields clear the stored value.
 */
public record AccountProfileUpdateRequest(
    @Size(max = 1000) String bio,
    @Size(max = 200) String location,
    @Size(max = 500) String website
) {}
