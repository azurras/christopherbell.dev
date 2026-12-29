package dev.christopherbell.account.trust.model;

import jakarta.validation.constraints.NotNull;

/** Request body for setting a trust relationship with another account. */
public record AccountTrustActionRequest(@NotNull AccountTrustType type) {}
