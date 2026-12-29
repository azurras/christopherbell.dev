package dev.christopherbell.account.model.dto;

import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.model.Role;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Builder;

/**
 * Request object for updating an existing account. Only non-null fields are applied.
 *
 * @param id         The unique identifier of the account to update (required)
 * @param firstName  Optional new first name
 * @param lastName   Optional new last name
 * @param email      Optional new email address
 * @param username   Optional new username
 * @param role       Optional new role
 * @param status     Optional new status
 * @param moderationReason Required audit reason when role or status changes
 */
@Builder
public record AccountUpdateRequest(
    @NotBlank @Size(max = 100) String id,
    @Size(max = 100) String firstName,
    @Size(max = 100) String lastName,
    @Email @Size(max = 254) String email,
    @Size(min = 3, max = 50) String username,
    Role role,
    AccountStatus status,
    @Size(max = 500) String moderationReason
) {}

