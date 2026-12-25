package dev.christopherbell.account.api;

import java.util.Collection;
import java.util.Map;

/** Published port for resolving account ids to public usernames. */
public interface AccountUsernameLookupPort {
  /** Returns a map of account id to username for the requested ids. */
  Map<String, String> usernamesByAccountIds(Collection<String> accountIds);
}
