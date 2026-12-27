package dev.christopherbell.configuration.filter;

import dev.christopherbell.configuration.RequestSizeProperties;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

/**
 * Servlet filter that rejects requests exceeding a configured maximum size.
 */
public class RequestSizeLimitFilter extends OncePerRequestFilter {

  private static final String REQUEST_TOO_LARGE = "REQUEST_TOO_LARGE";
  private static final String REQUEST_TOO_LARGE_DESCRIPTION =
      "The request body exceeds the allowed size.";

  private final long maxSizeBytes;
  private final ApiErrorResponseWriter errors;

  /** Creates a size limit filter for incoming HTTP requests. */
  public RequestSizeLimitFilter(long maxSizeBytes) {
    this(maxSizeBytes, new ApiErrorResponseWriter(new ObjectMapper()));
  }

  private RequestSizeLimitFilter(long maxSizeBytes, ApiErrorResponseWriter errors) {
    if (maxSizeBytes <= 0) {
      throw new IllegalArgumentException("request size limit must be positive");
    }
    if (maxSizeBytes >= Integer.MAX_VALUE) {
      throw new IllegalArgumentException("request size limit must be smaller than 2 GB");
    }
    this.maxSizeBytes = maxSizeBytes;
    this.errors = errors;
  }

  /** Creates a typed size limit filter from request size properties. */
  public RequestSizeLimitFilter(
      RequestSizeProperties properties, ApiErrorResponseWriter errors) {
    this(properties.defaultMax().toBytes(), errors);
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request,
      HttpServletResponse response,
      FilterChain filterChain) throws ServletException, IOException {
    long contentLength = request.getContentLengthLong();
    if (contentLength > maxSizeBytes) {
      reject(request, response);
      return;
    }

    try {
      HttpServletRequest boundedRequest = contentLength < 0
          ? cacheUnknownLengthBody(request, maxSizeBytes)
          : new SizeLimitedRequestWrapper(request, maxSizeBytes);
      filterChain.doFilter(boundedRequest, response);
    } catch (RequestPayloadTooLargeException tooLarge) {
      reject(request, response);
    }
  }

  private HttpServletRequest cacheUnknownLengthBody(HttpServletRequest request, long limit)
      throws IOException {
    byte[] body = request.getInputStream().readNBytes(Math.toIntExact(limit + 1));
    if (body.length > limit) {
      throw new RequestPayloadTooLargeException();
    }
    return new CachedBodyRequestWrapper(request, body);
  }

  private void reject(HttpServletRequest request, HttpServletResponse response) throws IOException {
    if (isJson(request)) {
      errors.write(
          response,
          HttpStatus.PAYLOAD_TOO_LARGE.value(),
          REQUEST_TOO_LARGE,
          REQUEST_TOO_LARGE_DESCRIPTION);
      return;
    }
    if (!response.isCommitted()) {
      response.resetBuffer();
      response.setStatus(HttpStatus.PAYLOAD_TOO_LARGE.value());
    }
  }

  private boolean isJson(HttpServletRequest request) {
    String contentType = request.getContentType();
    if (contentType == null) {
      return false;
    }
    String mediaType = contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
    return "application/json".equals(mediaType) || mediaType.endsWith("+json");
  }

  private static class SizeLimitedRequestWrapper extends HttpServletRequestWrapper {
    private final long maxSizeBytes;

    SizeLimitedRequestWrapper(HttpServletRequest request, long maxSizeBytes) {
      super(request);
      this.maxSizeBytes = maxSizeBytes;
    }

    @Override
    public ServletInputStream getInputStream() throws IOException {
      return new SizeLimitedServletInputStream(super.getInputStream(), maxSizeBytes);
    }

    @Override
    public BufferedReader getReader() throws IOException {
      return readerFor(this, getInputStream());
    }
  }

  /** Decodes a request body with its declared character encoding, or UTF-8 when none is set. */
  private static BufferedReader readerFor(HttpServletRequest request, ServletInputStream body) {
    var encoding = request.getCharacterEncoding();
    Charset charset = encoding == null || encoding.isBlank()
        ? StandardCharsets.UTF_8
        : Charset.forName(encoding);
    return new BufferedReader(new InputStreamReader(body, charset));
  }

  private static class CachedBodyRequestWrapper extends HttpServletRequestWrapper {
    private final byte[] body;

    CachedBodyRequestWrapper(HttpServletRequest request, byte[] body) {
      super(request);
      this.body = body;
    }

    @Override
    public int getContentLength() {
      return body.length;
    }

    @Override
    public long getContentLengthLong() {
      return body.length;
    }

    @Override
    public ServletInputStream getInputStream() {
      return new CachedBodyServletInputStream(body);
    }

    @Override
    public BufferedReader getReader() {
      return readerFor(this, getInputStream());
    }
  }

  private static class CachedBodyServletInputStream extends ServletInputStream {
    private final ByteArrayInputStream delegate;

    CachedBodyServletInputStream(byte[] body) {
      this.delegate = new ByteArrayInputStream(body);
    }

    @Override
    public int read() {
      return delegate.read();
    }

    @Override
    public int read(byte[] buffer, int offset, int length) {
      return delegate.read(buffer, offset, length);
    }

    @Override
    public boolean isFinished() {
      return delegate.available() == 0;
    }

    @Override
    public boolean isReady() {
      return true;
    }

    @Override
    public void setReadListener(ReadListener readListener) {
      try {
        if (isFinished()) {
          readListener.onAllDataRead();
        } else {
          readListener.onDataAvailable();
        }
      } catch (IOException failure) {
        readListener.onError(failure);
      }
    }
  }

  private static class SizeLimitedServletInputStream extends ServletInputStream {
    private final ServletInputStream delegate;
    private final long maxSizeBytes;
    private long bytesRead;

    SizeLimitedServletInputStream(ServletInputStream delegate, long maxSizeBytes) {
      this.delegate = delegate;
      this.maxSizeBytes = maxSizeBytes;
    }

    @Override
    public int read() throws IOException {
      int value = delegate.read();
      if (value != -1) {
        countBytes(1);
      }
      return value;
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
      int read = delegate.read(buffer, offset, length);
      if (read > 0) {
        countBytes(read);
      }
      return read;
    }

    @Override
    public boolean isFinished() {
      return delegate.isFinished();
    }

    @Override
    public boolean isReady() {
      return delegate.isReady();
    }

    @Override
    public void setReadListener(ReadListener readListener) {
      delegate.setReadListener(readListener);
    }

    private void countBytes(int count) throws RequestPayloadTooLargeException {
      bytesRead += count;
      if (bytesRead > maxSizeBytes) {
        throw new RequestPayloadTooLargeException();
      }
    }
  }

}
