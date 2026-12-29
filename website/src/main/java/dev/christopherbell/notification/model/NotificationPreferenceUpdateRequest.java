package dev.christopherbell.notification.model;

import jakarta.validation.constraints.NotNull;

/** API request for replacing notification category settings. */
public record NotificationPreferenceUpdateRequest(
    @NotNull Boolean mentions,
    @NotNull Boolean likes,
    @NotNull Boolean comments,
    @NotNull Boolean messages,
    @NotNull Boolean wflSessions
) {}
