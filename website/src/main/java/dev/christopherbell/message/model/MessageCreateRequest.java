package dev.christopherbell.message.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Builder;

@Builder
public record MessageCreateRequest(
    @NotBlank @Size(max = 50) String recipientUsername,
    @NotBlank @Size(max = 1000) String text
) {}
