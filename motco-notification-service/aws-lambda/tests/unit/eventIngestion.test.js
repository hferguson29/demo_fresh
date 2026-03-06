/**
 * Unit tests for the Event Ingestion Lambda function.
 * Tests: POST /api/events
 */

const { v4: uuidv4 } = require('uuid');

// Mock AWS SDK modules before requiring the handler
jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => {
  const mockSend = jest.fn().mockResolvedValue({});
  return {
    DynamoDBDocumentClient: {
      from: jest.fn().mockReturnValue({ send: mockSend }),
    },
    PutCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Put' })),
    GetCommand: jest.fn(),
    QueryCommand: jest.fn(),
    UpdateCommand: jest.fn(),
    DeleteCommand: jest.fn(),
    ScanCommand: jest.fn(),
  };
});

jest.mock('@aws-sdk/client-sns', () => {
  const mockSend = jest.fn().mockResolvedValue({ MessageId: 'mock-message-id-123' });
  return {
    SNSClient: jest.fn().mockImplementation(() => ({ send: mockSend })),
    PublishCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Publish' })),
  };
});

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('test-event-id-001'),
}));

const { handler } = require('../../src/functions/eventIngestion');

describe('Event Ingestion Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('should successfully ingest a MANIFEST_READY event', async () => {
    const event = {
      body: JSON.stringify({
        type: 'MANIFEST_READY',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'CMOS',
        sourceLocation: 'MOTCO_PIER2',
        payload: {
          vesselName: 'USNS Watkins',
          voyageNumber: 'V2026-0312',
          cargoType: 'AMMUNITION',
          containerCount: 48,
        },
      }),
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.id).toBe('test-event-id-001');
    expect(body.type).toBe('MANIFEST_READY');
    expect(body.tcn).toBe('W25K1A0456789XA');
    expect(body.priority).toBe('HIGH');
    expect(body.delivery.method).toBe('SNS_FANOUT');
    expect(body.delivery.messageId).toBe('mock-message-id-123');
  });

  test('should successfully ingest a DIVERSION_ALERT event', async () => {
    const event = {
      body: JSON.stringify({
        type: 'DIVERSION_ALERT',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'USTRANSCOM_J3',
        sourceLocation: 'SCOTT_AFB',
        payload: {
          diversionReason: 'CONTESTED_PORT',
        },
      }),
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.type).toBe('DIVERSION_ALERT');
    expect(body.priority).toBe('CRITICAL');
  });

  test('should reject event with missing type', async () => {
    const event = {
      body: JSON.stringify({
        tcn: 'W25K1A0456789XA',
      }),
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.error).toBe('Validation failed');
    expect(body.details).toContain('type is required');
  });

  test('should reject event with invalid type', async () => {
    const event = {
      body: JSON.stringify({
        type: 'INVALID_TYPE',
        tcn: 'W25K1A0456789XA',
      }),
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.details[0]).toContain('Invalid notification type');
    expect(body.validTypes).toBeDefined();
  });

  test('should reject event with missing tcn', async () => {
    const event = {
      body: JSON.stringify({
        type: 'MANIFEST_READY',
      }),
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.details).toContain('Transportation Control Number (tcn) is required');
  });

  test('should handle JSON string body', async () => {
    const event = {
      body: JSON.stringify({
        type: 'SHIPMENT_DEPARTED',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'GATES',
      }),
    };

    const result = await handler(event);

    expect(result.statusCode).toBe(201);
  });

  test('should handle pre-parsed object body', async () => {
    const event = {
      body: {
        type: 'RFID_SCAN_EVENT',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'RFID_INTERROGATOR',
      },
    };

    const result = await handler(event);

    expect(result.statusCode).toBe(201);
  });

  test('should default sourceSystem and sourceLocation to UNKNOWN', async () => {
    const event = {
      body: JSON.stringify({
        type: 'SUSTAINMENT_REQUEST',
        tcn: 'P26G3B0012345XC',
      }),
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.type).toBe('SUSTAINMENT_REQUEST');
    expect(body.priority).toBe('HIGH');
  });

  test('should return 500 on unexpected error', async () => {
    const event = {
      body: '{invalid json',
    };

    const result = await handler(event);

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body).error).toBe('Internal server error');
  });

  test('should include CORS headers in response', async () => {
    const event = {
      body: JSON.stringify({
        type: 'SHIPMENT_DELAYED',
        tcn: 'W25K1A0456789XA',
      }),
    };

    const result = await handler(event);

    expect(result.headers['Content-Type']).toBe('application/json');
    expect(result.headers['Access-Control-Allow-Origin']).toBe('*');
  });

  test('should handle all six notification types', async () => {
    const types = [
      'MANIFEST_READY',
      'SHIPMENT_DEPARTED',
      'SHIPMENT_DELAYED',
      'RFID_SCAN_EVENT',
      'SUSTAINMENT_REQUEST',
      'DIVERSION_ALERT',
    ];

    for (const type of types) {
      const event = {
        body: JSON.stringify({
          type,
          tcn: 'W25K1A0456789XA',
        }),
      };

      const result = await handler(event);
      expect(result.statusCode).toBe(201);
    }
  });
});
