package dev.christopherbell.account.api;

import java.util.Optional;

/** Published port for resolving the current authenticated account id across modules. */
public interface CurrentAccountPort {
  /** Returns the authenticated account id, or throws when unauthenticated. */
  String currentAccountId();

  /** Returns the authenticated account id when present. */
  Optional<String> currentAccountIdOptional();
}
