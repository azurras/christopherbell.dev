package dev.christopherbell.account.api;

import java.util.Optional;

/** Published port for resolving the current authenticated account id and role checks. */
public interface CurrentAccountPort {
  /** Returns the authenticated account id, or throws when unauthenticated. */
  String currentAccountId();

  /** Returns the authenticated account id when present (excluding anonymous tokens). */
  Optional<String> currentAccountIdOptional();

  /** Whether the current request holds a role at least as high as {@code requiredRoleName}. */
  boolean hasAuthority(String requiredRoleName);
}
