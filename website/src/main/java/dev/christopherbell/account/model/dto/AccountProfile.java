package dev.christopherbell.account.model.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import dev.christopherbell.account.model.AccountStatus;
import java.time.Instant;
import lombok.Builder;

/**
 * Public account profile data safe for rendering on user-facing pages.
 */
@Builder
public record AccountProfile(
    String id,
    String username,
    AccountStatus status,
    String bio,
    String location,
    String website,
    @JsonFormat(
        shape = JsonFormat.Shape.STRING,
        pattern = "uuuu-MM-dd'T'HH:mm:ss.SSS'Z'",
        timezone = "UTC")
    Instant joinedOn,
    long followerCount,
    long followingCount,
    long postCount,
    long replyCount,
    boolean followedByMe,
    boolean self
) {}
