package dev.christopherbell.account.model.dto;

/**
 * Full-replacement update payload for a member's public profile metadata.
 * Null or blank fields clear the stored value.
 */
public record AccountProfileUpdateRequest(
    String bio,
    String location,
    String website
) {}
