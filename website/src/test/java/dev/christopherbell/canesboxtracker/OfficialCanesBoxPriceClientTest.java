package dev.christopherbell.canesboxtracker;

import java.time.Clock;
import tools.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerProperties;
import dev.christopherbell.testsupport.HeadersThenStallServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.GZIPOutputStream;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class OfficialCanesBoxPriceClientTest {
  private static final int MAXIMUM_JSON_RESPONSE_BYTES = 4 * 1024 * 1024;
  private static final int MAXIMUM_FALLBACK_RESPONSE_BYTES = 8 * 1024 * 1024;

  @Test
  void failureDescriptionUsesExceptionTypeWhenMessageIsMissing() {
    assertEquals(
        "IOException",
        OfficialCanesBoxPriceClient.describeFailure(new IOException()));
    assertEquals(
        "IOException",
        OfficialCanesBoxPriceClient.describeFailure(new IOException("  ")));
    assertEquals(
        "connection timed out",
        OfficialCanesBoxPriceClient.describeFailure(new IOException("connection timed out")));
  }

  @Test
  void findBoxComboPriceFindsNestedOfficialMenuPrice() throws Exception {
    var properties = new CanesBoxTrackerProperties();
    properties.setItemName("The Box Combo");
    var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

    var price = client.findBoxComboPrice("""
        {
          "categories": [
            {
              "products": [
                {"name": "Three Finger Combo", "cost": 999},
                {"name": "The Box Combo", "cost": 1299}
              ]
            }
          ]
        }
        """);

    assertTrue(price.isPresent());
    assertEquals(new BigDecimal("12.99"), price.get());
  }

  @Test
  void fetchBoxComboPriceUsesOfficialGraphQlMenuForNearestMetroRestaurant() throws Exception {
    var sawLocationSearch = new AtomicBoolean(false);
    var sawMenuLookup = new AtomicBoolean(false);
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange -> {
      assertEquals("POST", exchange.getRequestMethod());
      assertEquals("web", exchange.getRequestHeaders().getFirst("olo-platform"));
      assertEquals("web", exchange.getRequestHeaders().getFirst("nomnom-platform"));
      assertEquals("web", exchange.getRequestHeaders().getFirst("platform"));
      assertNotNull(exchange.getRequestHeaders().getFirst("app-version"));

      var requestBody = new String(exchange.getRequestBody().readAllBytes());
      String body;
      if (requestBody.contains("\"operationName\":\"Restaurants\"")) {
        sawLocationSearch.set(true);
        assertTrue(requestBody.contains("\"latitude\":30.2672"));
        assertTrue(requestBody.contains("\"longitude\":-97.7431"));
        body = """
            {
              "data": {
                "restaurants": [
                  {
                    "id": 123993,
                    "slug": "raising-canes-micros-qa-demo-vendor",
                    "extRef": "OLO",
                    "name": "Raising Cane's Micros QA Demo Vendor",
                    "streetAddress": "1 World Trade Center",
                    "city": "New York",
                    "state": "NY",
                    "zip": "10007",
                    "distance": 0.4,
                    "supportsOnlineOrdering": true
                  },
                  {
                    "id": 146171,
                    "slug": "raising-canes-xpient-sandbox-demo-vendor",
                    "extRef": "OLO",
                    "name": "Raising Cane's Xpient Demo Vendor",
                    "streetAddress": "1 World Trade Center",
                    "city": "New York",
                    "state": "NY",
                    "zip": "10006",
                    "distance": 0.4,
                    "supportsOnlineOrdering": true
                  },
                  {
                    "id": 201791,
                    "slug": "raising-canes-888",
                    "extRef": "0888",
                    "name": "Raising Cane's #888",
                    "streetAddress": "1501 Broadway",
                    "city": "New York",
                    "state": "NY",
                    "zip": "10036",
                    "distance": 3.2,
                    "supportsOnlineOrdering": true
                  },
                  {
                    "id": 201800,
                    "slug": "raising-canes-879",
                    "extRef": "0879",
                    "name": "Raising Cane's #879",
                    "streetAddress": "20 Astor Place",
                    "city": "Austin",
                    "state": "TX",
                    "zip": "78701",
                    "distance": 1.4,
                    "supportsOnlineOrdering": true
                  }
                ]
              }
            }
            """;
      } else if (requestBody.contains("\"operationName\":\"Restaurant\"")) {
        sawMenuLookup.set(true);
        assertTrue(requestBody.contains("\"id\":201800"));
        assertTrue(requestBody.contains("cost"));
        assertTrue(!requestBody.contains("baseCost"));
        assertTrue(!requestBody.contains("basePrice"));
        assertTrue(!requestBody.contains("\\n                  price\\n"));
        body = """
            {
              "data": {
                "restaurant": {
                  "id": 201800,
                  "slug": "raising-canes-879",
                  "menu": {
                    "categories": [
                      {
                        "products": [
                          {"name": "The Box Combo", "cost": 1499}
                        ]
                      }
                    ]
                  }
                }
              }
            }
            """;
      } else {
        body = "{\"errors\":[{\"message\":\"unexpected operation\"}]}";
      }
      exchange.getResponseHeaders().add("Content-Type", "application/json");
      exchange.sendResponseHeaders(200, body.getBytes().length);
      exchange.getResponseBody().write(body.getBytes());
      exchange.close();
    });
    server.start();
    try {
      var properties = new CanesBoxTrackerProperties();
      properties.setGraphQlUrl("http://localhost:" + server.getAddress().getPort() + "/graphql");
      properties.setItemName("The Box Combo");
      properties.setOfficialSamplesPerMetro(1);
      var target = new CanesBoxTrackerProperties.MetroTarget();
      target.setMetroName("Austin-Round Rock");
      target.setCity("Austin");
      target.setState("TX");
      target.setLatitude(30.2672);
      target.setLongitude(-97.7431);
      target.setRestaurantRef("stale-public-slug");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertTrue(sawLocationSearch.get());
      assertTrue(sawMenuLookup.get());
      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("14.99"), result.getPrice());
      assertEquals("OFFICIAL_API", result.getSourceName());
      assertEquals("VERIFIED", result.getQualityStatus());
      assertEquals("raising-canes-879", result.getRestaurantRef());
      assertEquals("Raising Cane's #879", result.getRestaurantName());
      assertEquals("20 Astor Place, Austin, TX 78701", result.getAddress());
      assertEquals("https://order.raisingcanes.com/location/raising-canes-879/menu", result.getSourceUrl());
      assertNotNull(result.getRawResponseHash());
      assertEquals(1, result.getSampleCount());
      assertEquals(new BigDecimal("14.99"), result.getMinPrice());
      assertEquals(new BigDecimal("14.99"), result.getMaxPrice());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceAveragesMultipleStoresInMetroAndRecordsStoreSamples() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange -> {
      var requestBody = new String(exchange.getRequestBody().readAllBytes());
      String body;
      if (requestBody.contains("\"operationName\":\"Restaurants\"")) {
        body = """
            {
              "data": {
                "restaurants": [
                  {
                    "id": 201800,
                    "slug": "raising-canes-800",
                    "extRef": "0800",
                    "name": "Raising Cane's #800",
                    "streetAddress": "100 First St",
                    "city": "Austin",
                    "state": "TX",
                    "zip": "78701",
                    "distance": 1.2,
                    "supportsOnlineOrdering": true
                  },
                  {
                    "id": 201801,
                    "slug": "raising-canes-801",
                    "extRef": "0801",
                    "name": "Raising Cane's #801",
                    "streetAddress": "200 Second St",
                    "city": "Austin",
                    "state": "TX",
                    "zip": "78702",
                    "distance": 2.4,
                    "supportsOnlineOrdering": true
                  },
                  {
                    "id": 201802,
                    "slug": "raising-canes-802",
                    "extRef": "0802",
                    "name": "Raising Cane's #802",
                    "streetAddress": "300 Third St",
                    "city": "Austin",
                    "state": "TX",
                    "zip": "78703",
                    "distance": 4.1,
                    "supportsOnlineOrdering": true
                  }
                ]
              }
            }
            """;
      } else if (requestBody.contains("\"id\":201800")) {
        body = """
            {"data":{"restaurant":{"id":201800,"slug":"raising-canes-800","menu":{"categories":[{"products":[{"name":"The Box Combo","cost":1299}]}]}}}}
            """;
      } else if (requestBody.contains("\"id\":201801")) {
        body = "{\"errors\":[{\"message\":\"store unavailable\"}]}";
      } else if (requestBody.contains("\"id\":201802")) {
        body = """
            {"data":{"restaurant":{"id":201802,"slug":"raising-canes-802","menu":{"categories":[{"products":[{"name":"The Box Combo","cost":1350}]}]}}}}
            """;
      } else {
        body = "{\"errors\":[{\"message\":\"unexpected\"}]}";
      }
      exchange.getResponseHeaders().add("Content-Type", "application/json");
      exchange.sendResponseHeaders(200, body.getBytes().length);
      exchange.getResponseBody().write(body.getBytes());
      exchange.close();
    });
    server.start();
    try {
      var properties = new CanesBoxTrackerProperties();
      properties.setGraphQlUrl("http://localhost:" + server.getAddress().getPort() + "/graphql");
      properties.setItemName("The Box Combo");
      properties.setOfficialSamplesPerMetro(3);
      var target = new CanesBoxTrackerProperties.MetroTarget();
      target.setMetroName("Austin-Round Rock");
      target.setCity("Austin");
      target.setState("TX");
      target.setLatitude(30.2672);
      target.setLongitude(-97.7431);
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("SUCCESS", result.getStatus());
      // (12.99 + 13.50) / 2 = 13.245 -> 13.25 HALF_UP
      assertEquals(new BigDecimal("13.25"), result.getPrice());
      assertEquals(new BigDecimal("12.99"), result.getMinPrice());
      assertEquals(new BigDecimal("13.50"), result.getMaxPrice());
      assertEquals(2, result.getSampleCount());
      assertEquals(2, result.getStoreSamples().size());
      assertEquals("raising-canes-800", result.getRestaurantRef());
      assertEquals("raising-canes-800", result.getStoreSamples().get(0).restaurantRef());
      assertEquals("raising-canes-802", result.getStoreSamples().get(1).restaurantRef());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void restaurantUriEncodesRefsWithPathSeparators() {
    var properties = new CanesBoxTrackerProperties();
    properties.setApiBaseUrl("https://nomnom-prod-api.raisingcanes.com/");
    var target = new CanesBoxTrackerProperties.MetroTarget();
    target.setRestaurantRef("tx/austin/415-w-martin-luther-king-jr-blvd");
    var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

    var uri = client.restaurantUri(target);

    assertEquals(
        "https://nomnom-prod-api.raisingcanes.com/restaurants/byref/tx%2Faustin%2F415-w-martin-luther-king-jr-blvd",
        uri.toString());
  }

  @Test
  void fetchBoxComboPriceFallsBackToPublicMenuWhenOfficialApiIsBlocked() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-286", exchange -> {
      exchange.sendResponseHeaders(403, -1);
      exchange.close();
    });
    server.createContext("/allmenus", exchange -> {
      var body = """
          {
            "@type": "MenuItem",
            "name": "The Box Combo",
            "offers": [
              {"@type": "Offer", "Price": "11.49", "priceCurrency": "USD"}
            ]
          }
          """;
      exchange.getResponseHeaders().add("Content-Type", "text/html");
      exchange.sendResponseHeaders(200, body.getBytes().length);
      exchange.getResponseBody().write(body.getBytes());
      exchange.close();
    });
    server.start();
    try {
      var properties = new CanesBoxTrackerProperties();
      properties.setApiBaseUrl("http://localhost:" + server.getAddress().getPort());
      properties.setPublicMenuFallbackEnabled(true);
      var target = new CanesBoxTrackerProperties.MetroTarget();
      target.setMetroName("Dallas-Fort Worth-Arlington");
      target.setRestaurantRef("raising-canes-286");
      target.setFallbackMenuUrl("http://localhost:" + server.getAddress().getPort() + "/allmenus");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("11.49"), result.getPrice());
      assertEquals("PUBLIC_MENU", result.getSourceName());
      assertEquals(target.getFallbackMenuUrl(), result.getSourceUrl());
      assertEquals("PROVISIONAL", result.getQualityStatus());
      assertNotNull(result.getRawResponseHash());
      assertEquals("The Box Combo", result.getMatchedItemName());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceDoesNotUsePublicMenuFallbackByDefault() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-286", exchange -> {
      exchange.sendResponseHeaders(403, -1);
      exchange.close();
    });
    server.createContext("/allmenus", exchange -> {
      var body = """
          {
            "@type": "MenuItem",
            "name": "The Box Combo",
            "offers": [
              {"@type": "Offer", "Price": "14.99", "priceCurrency": "USD"}
            ]
          }
          """;
      exchange.sendResponseHeaders(200, body.getBytes().length);
      exchange.getResponseBody().write(body.getBytes());
      exchange.close();
    });
    server.start();
    try {
      var properties = new CanesBoxTrackerProperties();
      properties.setApiBaseUrl("http://localhost:" + server.getAddress().getPort());
      var target = new CanesBoxTrackerProperties.MetroTarget();
      target.setMetroName("Dallas-Fort Worth-Arlington");
      target.setRestaurantRef("raising-canes-286");
      target.setFallbackMenuUrl("http://localhost:" + server.getAddress().getPort() + "/allmenus");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("FAILED", result.getStatus());
      assertEquals("EXCLUDED", result.getQualityStatus());
      assertNull(result.getPrice());
      assertTrue(result.getFailureReason().contains("Official Cane's API returned HTTP 403"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceRejectsImplausiblyLowPublicMenuFallbackPrice() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-286", exchange -> {
      exchange.sendResponseHeaders(403, -1);
      exchange.close();
    });
    server.createContext("/stale-allmenus", exchange -> {
      var body = """
          {
            "@type": "MenuItem",
            "name": "The Box Combo",
            "offers": [
              {"@type": "Offer", "Price": "7.80", "priceCurrency": "USD"}
            ]
          }
          """;
      exchange.getResponseHeaders().add("Content-Type", "text/html");
      exchange.sendResponseHeaders(200, body.getBytes().length);
      exchange.getResponseBody().write(body.getBytes());
      exchange.close();
    });
    server.start();
    try {
      var properties = new CanesBoxTrackerProperties();
      properties.setApiBaseUrl("http://localhost:" + server.getAddress().getPort());
      properties.setMinimumPublicMenuPrice(new BigDecimal("10.00"));
      properties.setPublicMenuFallbackEnabled(true);
      var target = new CanesBoxTrackerProperties.MetroTarget();
      target.setMetroName("Dallas-Fort Worth-Arlington");
      target.setRestaurantRef("raising-canes-286");
      target.setFallbackMenuUrl("http://localhost:" + server.getAddress().getPort() + "/stale-allmenus");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("FAILED", result.getStatus());
      assertEquals("EXCLUDED", result.getQualityStatus());
      assertNull(result.getPrice());
      assertTrue(result.getFailureReason().contains("implausibly low"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceStoresOfficialAuditMetadata() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-101", exchange -> {
      var body = """
          {
            "products": [
              {"name": "The Box Combo", "cost": 1299}
            ]
          }
          """;
      exchange.getResponseHeaders().add("Content-Type", "application/json");
      exchange.sendResponseHeaders(200, body.getBytes().length);
      exchange.getResponseBody().write(body.getBytes());
      exchange.close();
    });
    server.start();
    try {
      var properties = new CanesBoxTrackerProperties();
      properties.setApiBaseUrl("http://localhost:" + server.getAddress().getPort());
      properties.setItemName("The Box Combo");
      var target = new CanesBoxTrackerProperties.MetroTarget();
      target.setMetroName("Austin-Round Rock");
      target.setRestaurantRef("raising-canes-101");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("12.99"), result.getPrice());
      assertEquals("OFFICIAL_API", result.getSourceName());
      assertEquals("VERIFIED", result.getQualityStatus());
      assertNotNull(result.getRawResponseHash());
      assertEquals("The Box Combo", result.getMatchedItemName());
      assertNotNull(result.getSourceFetchedOn());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceAcceptsGraphQlResponseAtExactLimit() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange -> {
      var requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      var body = requestBody.contains("\"operationName\":\"Restaurants\"")
          ? padded(locationSearchBody(), MAXIMUM_JSON_RESPONSE_BYTES)
          : menuBody();
      respond(exchange, 200, body);
    });
    server.start();
    try {
      var properties = propertiesFor(server);
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(coordinateTarget());

      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("14.99"), result.getPrice());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceAcceptsGraphQlCreatedResponses() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange -> {
      var requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      var body = requestBody.contains("\"operationName\":\"Restaurants\"")
          ? locationSearchBody()
          : menuBody();
      respond(exchange, 201, body);
    });
    server.start();
    try {
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), propertiesFor(server), Clock.systemUTC());

      var result = client.fetchBoxComboPrice(coordinateTarget());

      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("14.99"), result.getPrice());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceRejectsGraphQlResponseOneBytePastLimitWithoutLeakingBody()
      throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange -> respond(
        exchange,
        200,
        padded("{\"secret-upstream-body\":true}", MAXIMUM_JSON_RESPONSE_BYTES + 1)));
    server.createContext("/restaurants/byref/raising-canes-101", exchange ->
        respond(exchange, 503, "restaurant-secret-body"));
    server.start();
    try {
      var properties = propertiesFor(server);
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(coordinateTarget());

      assertEquals("FAILED", result.getStatus());
      assertTrue(result.getFailureReason().contains("4194304 byte limit"));
      assertTrue(!result.getFailureReason().contains("secret-upstream-body"));
      assertTrue(!result.getFailureReason().contains("restaurant-secret-body"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceAcceptsRestaurantJsonAtExactLimit() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-101", exchange ->
        respond(exchange, 200, padded(menuBody(), MAXIMUM_JSON_RESPONSE_BYTES)));
    server.start();
    try {
      var properties = propertiesFor(server);
      properties.setGraphQlUrl("");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(coordinateTarget());

      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("14.99"), result.getPrice());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceRejectsRestaurantJsonOneBytePastLimit() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-101", exchange ->
        respond(exchange, 200, padded(menuBody(), MAXIMUM_JSON_RESPONSE_BYTES + 1)));
    server.start();
    try {
      var properties = propertiesFor(server);
      properties.setGraphQlUrl("");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(coordinateTarget());

      assertEquals("FAILED", result.getStatus());
      assertTrue(result.getFailureReason().contains("4194304 byte limit"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceAcceptsPublicMenuFallbackAtExactLimit() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-101", exchange ->
        respond(exchange, 503, "official unavailable"));
    server.createContext("/fallback", exchange -> respond(
        exchange,
        200,
        padded(publicMenuBody(), MAXIMUM_FALLBACK_RESPONSE_BYTES)));
    server.start();
    try {
      var properties = propertiesFor(server);
      properties.setGraphQlUrl("");
      properties.setPublicMenuFallbackEnabled(true);
      var target = coordinateTarget();
      target.setFallbackMenuUrl(serverUrl(server) + "/fallback");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("SUCCESS", result.getStatus());
      assertEquals(new BigDecimal("14.99"), result.getPrice());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceRejectsPublicMenuFallbackOneBytePastLimit() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-101", exchange ->
        respond(exchange, 503, "official unavailable"));
    server.createContext("/fallback", exchange -> respond(
        exchange,
        200,
        padded(publicMenuBody(), MAXIMUM_FALLBACK_RESPONSE_BYTES + 1)));
    server.start();
    try {
      var properties = propertiesFor(server);
      properties.setGraphQlUrl("");
      properties.setPublicMenuFallbackEnabled(true);
      var target = coordinateTarget();
      target.setFallbackMenuUrl(serverUrl(server) + "/fallback");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("FAILED", result.getStatus());
      assertTrue(result.getFailureReason().contains("8388608 byte limit"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceRejectsGzipFallbackThatExpandsOneBytePastLimit() throws Exception {
    var expandedBody = padded(publicMenuBody(), MAXIMUM_FALLBACK_RESPONSE_BYTES + 1);
    var compressedBody = gzip(expandedBody);
    assertTrue(compressedBody.length < MAXIMUM_FALLBACK_RESPONSE_BYTES);
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/restaurants/byref/raising-canes-101", exchange ->
        respond(exchange, 503, "official unavailable"));
    server.createContext("/fallback", exchange -> {
      exchange.getResponseHeaders().add("Content-Encoding", "gzip");
      exchange.sendResponseHeaders(200, compressedBody.length);
      exchange.getResponseBody().write(compressedBody);
      exchange.close();
    });
    server.start();
    try {
      var properties = propertiesFor(server);
      properties.setGraphQlUrl("");
      properties.setPublicMenuFallbackEnabled(true);
      var target = coordinateTarget();
      target.setFallbackMenuUrl(serverUrl(server) + "/fallback");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = client.fetchBoxComboPrice(target);

      assertEquals("FAILED", result.getStatus());
      assertTrue(result.getFailureReason().contains("8388608 byte limit"));
      assertTrue(!result.getFailureReason().contains("The Box Combo"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchBoxComboPriceWhenOfficialResponseStallsAfterHeadersHonorsRequestTimeout()
      throws Exception {
    try (var stall = new HeadersThenStallServer()) {
      var properties = new CanesBoxTrackerProperties();
      properties.setApiBaseUrl(stall.uri("").toString());
      properties.setGraphQlUrl("");
      properties.setRequestTimeout(Duration.ofMillis(150));
      properties.setItemName("The Box Combo");
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var result = stall.callWhileBodyStalls(
          () -> client.fetchBoxComboPrice(coordinateTarget()), Duration.ofSeconds(1));

      assertEquals("FAILED", result.getStatus());
      assertTrue(result.getFailureReason().contains("timed out"));
    }
  }

  @Test
  void fetchNearbyBoxComboPricesSortsByDistanceThenIdAndCapsAtSampleLimit() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange -> {
      var requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      if (requestBody.contains("\"operationName\":\"Restaurants\"")) {
        respond(exchange, 200, """
            {"data":{"restaurants":[
              {"id":202,"slug":"s-202","extRef":"202","name":"Store 202","streetAddress":"2 Oak","city":"Austin","state":"TX","zip":"78701","distance":1.5,"supportsOnlineOrdering":true},
              {"id":101,"slug":"s-101","extRef":"101","name":"Store 101","streetAddress":"1 Main","city":"Austin","state":"TX","zip":"78701","distance":1.5,"supportsOnlineOrdering":true},
              {"id":303,"slug":"s-303","extRef":"303","name":"Store 303","streetAddress":"3 Elm","city":"Austin","state":"TX","zip":"78701","distance":2.0,"supportsOnlineOrdering":true}
            ]}}
            """);
        return;
      }
      if (requestBody.contains("\"id\":101")) {
        respond(exchange, 200, "{\"products\":[{\"name\":\"The Box Combo\",\"cost\":1299}]}");
      } else if (requestBody.contains("\"id\":202")) {
        respond(exchange, 200, "{\"products\":[{\"name\":\"The Box Combo\",\"cost\":1349}]}");
      } else {
        respond(exchange, 200, "{\"products\":[{\"name\":\"The Box Combo\",\"cost\":1399}]}");
      }
    });
    server.start();
    try {
      var properties = propertiesFor(server);
      properties.setOfficialSamplesPerMetro(2);
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      var stores = client.fetchNearbyBoxComboPrices(30.2672, -97.7431);

      assertEquals(List.of("s-101", "s-202"),
          stores.stream().map(s -> s.restaurantRef()).toList());
      assertEquals(new BigDecimal("12.99"), stores.get(0).price());
      assertEquals(new BigDecimal("13.49"), stores.get(1).price());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void fetchNearbyBoxComboPricesReturnsEmptyWhenNoStoresFoundAndThrowsWhenUrlBlank() throws Exception {
    var server = HttpServer.create(new InetSocketAddress(0), 0);
    server.createContext("/graphql", exchange ->
        respond(exchange, 200, "{\"data\":{\"restaurants\":[]}}"));
    server.start();
    try {
      var properties = propertiesFor(server);
      var client = new OfficialCanesBoxPriceClient(new ObjectMapper(), properties, Clock.systemUTC());

      assertTrue(client.fetchNearbyBoxComboPrices(30.2672, -97.7431).isEmpty());

      var blankProps = new CanesBoxTrackerProperties();
      blankProps.setGraphQlUrl("");
      var blankClient = new OfficialCanesBoxPriceClient(new ObjectMapper(), blankProps, Clock.systemUTC());
      org.junit.jupiter.api.Assertions.assertThrows(
          IllegalStateException.class, () -> blankClient.fetchNearbyBoxComboPrices(30.2672, -97.7431));
    } finally {
      server.stop(0);
    }
  }

  private CanesBoxTrackerProperties propertiesFor(HttpServer server) {
    var properties = new CanesBoxTrackerProperties();
    properties.setApiBaseUrl(serverUrl(server));
    properties.setGraphQlUrl(serverUrl(server) + "/graphql");
    properties.setItemName("The Box Combo");
    return properties;
  }

  private CanesBoxTrackerProperties.MetroTarget coordinateTarget() {
    var target = new CanesBoxTrackerProperties.MetroTarget();
    target.setMetroName("Austin-Round Rock");
    target.setCity("Austin");
    target.setState("TX");
    target.setLatitude(30.2672);
    target.setLongitude(-97.7431);
    target.setRestaurantRef("raising-canes-101");
    return target;
  }

  private String locationSearchBody() {
    return """
        {"data":{"restaurants":[{
          "id":101,
          "slug":"raising-canes-101",
          "extRef":"0101",
          "name":"Raising Cane's #101",
          "streetAddress":"100 Main Street",
          "city":"Austin",
          "state":"TX",
          "zip":"78701",
          "distance":1.0,
          "supportsOnlineOrdering":true
        }]}}
        """;
  }

  private String menuBody() {
    return "{\"products\":[{\"name\":\"The Box Combo\",\"cost\":1499}]}";
  }

  private String publicMenuBody() {
    return "{\"name\":\"The Box Combo\",\"Price\":\"14.99\"}";
  }

  private String padded(String body, int byteCount) {
    return body + " ".repeat(byteCount - body.getBytes(StandardCharsets.UTF_8).length);
  }

  private byte[] gzip(String body) throws IOException {
    var output = new ByteArrayOutputStream();
    try (var gzip = new GZIPOutputStream(output)) {
      gzip.write(body.getBytes(StandardCharsets.UTF_8));
    }
    return output.toByteArray();
  }

  private String serverUrl(HttpServer server) {
    return "http://localhost:" + server.getAddress().getPort();
  }

  private void respond(com.sun.net.httpserver.HttpExchange exchange, int status, String body)
      throws IOException {
    var bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.sendResponseHeaders(status, bytes.length);
    exchange.getResponseBody().write(bytes);
    exchange.close();
  }
}
