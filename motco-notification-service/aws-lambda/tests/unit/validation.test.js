/**
 * Unit tests for shared validation utilities.
 */

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: jest.fn() }),
  },
  PutCommand: jest.fn(),
  GetCommand: jest.fn(),
  QueryCommand: jest.fn(),
  UpdateCommand: jest.fn(),
  DeleteCommand: jest.fn(),
  ScanCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PublishCommand: jest.fn(),
}));

const { validateEventPayload, validateSubscriberPayload, buildResponse } = require('../../src/shared/validation');

describe('Validation Utilities', () => {
  describe('validateEventPayload', () => {
    test('should accept valid MANIFEST_READY event', () => {
      const result = validateEventPayload({
        type: 'MANIFEST_READY',
        tcn: 'W25K1A0456789XA',
      });
      expect(result.valid).toBe(true);
    });

    test('should accept all valid notification types', () => {
      const validTypes = [
        'MANIFEST_READY',
        'SHIPMENT_DEPARTED',
        'SHIPMENT_DELAYED',
        'RFID_SCAN_EVENT',
        'SUSTAINMENT_REQUEST',
        'DIVERSION_ALERT',
      ];

      for (const type of validTypes) {
        const result = validateEventPayload({ type, tcn: 'TEST-TCN' });
        expect(result.valid).toBe(true);
      }
    });

    test('should reject null body', () => {
      const result = validateEventPayload(null);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Request body is required');
    });

    test('should reject missing type', () => {
      const result = validateEventPayload({ tcn: 'TEST-TCN' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('type is required');
    });

    test('should reject invalid type', () => {
      const result = validateEventPayload({
        type: 'INVALID_TYPE',
        tcn: 'TEST-TCN',
      });
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('Invalid notification type');
    });

    test('should reject missing tcn', () => {
      const result = validateEventPayload({ type: 'MANIFEST_READY' });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Transportation Control Number (tcn) is required');
    });

    test('should report multiple errors', () => {
      const result = validateEventPayload({});
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('validateSubscriberPayload', () => {
    test('should accept valid subscriber', () => {
      const result = validateSubscriberPayload({
        name: 'Test System',
        endpoint: 'http://example.com/notifications',
        eventTypes: ['MANIFEST_READY', 'DIVERSION_ALERT'],
      });
      expect(result.valid).toBe(true);
    });

    test('should accept subscriber without eventTypes', () => {
      const result = validateSubscriberPayload({
        name: 'Minimal',
        endpoint: 'http://example.com',
      });
      expect(result.valid).toBe(true);
    });

    test('should reject null body', () => {
      const result = validateSubscriberPayload(null);
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('Request body is required');
    });

    test('should reject missing name', () => {
      const result = validateSubscriberPayload({
        endpoint: 'http://example.com',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('name is required');
    });

    test('should reject missing endpoint', () => {
      const result = validateSubscriberPayload({
        name: 'Test',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('endpoint is required');
    });

    test('should reject non-array eventTypes', () => {
      const result = validateSubscriberPayload({
        name: 'Test',
        endpoint: 'http://example.com',
        eventTypes: 'MANIFEST_READY',
      });
      expect(result.valid).toBe(false);
      expect(result.errors).toContain('eventTypes must be an array');
    });

    test('should reject invalid event types in array', () => {
      const result = validateSubscriberPayload({
        name: 'Test',
        endpoint: 'http://example.com',
        eventTypes: ['MANIFEST_READY', 'INVALID_TYPE'],
      });
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain('Invalid event types: INVALID_TYPE');
    });
  });

  describe('buildResponse', () => {
    test('should build a standard API Gateway response', () => {
      const result = buildResponse(200, { message: 'OK' });

      expect(result.statusCode).toBe(200);
      expect(result.headers['Content-Type']).toBe('application/json');
      expect(result.headers['Access-Control-Allow-Origin']).toBe('*');
      expect(JSON.parse(result.body)).toEqual({ message: 'OK' });
    });

    test('should handle 400 error response', () => {
      const result = buildResponse(400, { error: 'Bad request' });

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body).error).toBe('Bad request');
    });

    test('should handle 500 error response', () => {
      const result = buildResponse(500, { error: 'Internal server error' });

      expect(result.statusCode).toBe(500);
    });
  });
});
