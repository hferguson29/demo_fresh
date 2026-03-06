/**
 * API Parity Tests
 *
 * Verify that the new AWS Lambda endpoints match the legacy API behavior.
 * These tests ensure full feature parity with the existing Express.js service:
 *
 * Legacy:                          New:
 * POST /api/events           ->    eventIngestion Lambda
 * GET /api/events/:id        ->    eventQuery Lambda
 * GET /api/events             ->    eventQuery Lambda
 * POST /api/events/:id/retry ->    eventRetry Lambda
 * POST /api/subscribe        ->    subscriberManagement Lambda
 * DELETE /api/subscribe/:id  ->    subscriberManagement Lambda
 * GET /api/health            ->    healthCheck Lambda
 *
 * Each test validates that the response structure matches what the legacy
 * service returns, ensuring downstream consumers are not broken.
 */

const mockDynamoSend = jest.fn();
const mockSnsSend = jest.fn();
const mockDynamoClientSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({ send: mockDynamoClientSend })),
  DescribeTableCommand: jest.fn().mockImplementation((params) => params),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
  },
  PutCommand: jest.fn().mockImplementation((params) => params),
  GetCommand: jest.fn().mockImplementation((params) => params),
  QueryCommand: jest.fn().mockImplementation((params) => params),
  UpdateCommand: jest.fn().mockImplementation((params) => params),
  DeleteCommand: jest.fn().mockImplementation((params) => params),
  ScanCommand: jest.fn().mockImplementation((params) => params),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: mockSnsSend })),
  PublishCommand: jest.fn().mockImplementation((params) => params),
}));

jest.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PutMetricDataCommand: jest.fn(),
}));

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('parity-test-id-001'),
}));

describe('API Parity with Legacy Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({});
    mockSnsSend.mockResolvedValue({ MessageId: 'parity-msg-001' });
    mockDynamoClientSend.mockResolvedValue({
      Table: { TableStatus: 'ACTIVE', ItemCount: 42 },
    });
  });

  describe('POST /api/events — Event Ingestion', () => {
    test('should return same response structure as legacy service', async () => {
      const { handler } = require('../../src/functions/eventIngestion');

      const event = {
        body: JSON.stringify({
          type: 'MANIFEST_READY',
          tcn: 'W25K1A0456789XA',
          sourceSystem: 'CMOS',
          sourceLocation: 'MOTCO_PIER2',
          payload: {
            vesselName: 'USNS Watkins',
            containerCount: 48,
          },
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      // Legacy response fields
      expect(body).toHaveProperty('id');
      expect(body).toHaveProperty('type', 'MANIFEST_READY');
      expect(body).toHaveProperty('tcn', 'W25K1A0456789XA');
      expect(body).toHaveProperty('priority', 'HIGH');
      expect(body).toHaveProperty('createdAt');
      expect(body).toHaveProperty('delivery');

      // Status code matches legacy (201 for created)
      expect(result.statusCode).toBe(201);
    });

    test('should return 400 for invalid type (matches legacy validation)', async () => {
      const { handler } = require('../../src/functions/eventIngestion');

      const event = {
        body: JSON.stringify({
          type: 'NONEXISTENT_TYPE',
          tcn: 'TCN-001',
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(400);
      expect(body).toHaveProperty('validTypes');
      expect(body.validTypes).toContain('MANIFEST_READY');
      expect(body.validTypes).toContain('SHIPMENT_DEPARTED');
      expect(body.validTypes).toContain('SHIPMENT_DELAYED');
      expect(body.validTypes).toContain('RFID_SCAN_EVENT');
      expect(body.validTypes).toContain('SUSTAINMENT_REQUEST');
      expect(body.validTypes).toContain('DIVERSION_ALERT');
    });

    test('should return 400 for missing tcn (matches legacy validation)', async () => {
      const { handler } = require('../../src/functions/eventIngestion');

      const event = {
        body: JSON.stringify({
          type: 'MANIFEST_READY',
        }),
      };

      const result = await handler(event);

      expect(result.statusCode).toBe(400);
    });
  });

  describe('GET /api/events/:id — Event Retrieval', () => {
    test('should return same fields as legacy event object', async () => {
      const { handler } = require('../../src/functions/eventQuery');

      mockDynamoSend.mockResolvedValueOnce({
        Item: {
          eventId: 'evt-001',
          type: 'SHIPMENT_DEPARTED',
          tcn: 'W25K1A0456789XA',
          sourceSystem: 'GATES',
          sourceLocation: 'MOTCO',
          priority: 'HIGH',
          payload: { vesselName: 'USNS Watkins' },
          createdAt: '2026-03-10T09:00:00Z',
          deliveryReport: {
            DTTS: { status: 'SUCCESS', timestamp: '2026-03-10T09:00:01Z' },
          },
          status: 'PUBLISHED',
        },
      });

      const event = {
        pathParameters: { id: 'evt-001' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      // Legacy response uses 'id', new uses 'eventId' internally but maps to 'id'
      expect(body).toHaveProperty('id', 'evt-001');
      expect(body).toHaveProperty('type', 'SHIPMENT_DEPARTED');
      expect(body).toHaveProperty('tcn', 'W25K1A0456789XA');
      expect(body).toHaveProperty('sourceSystem', 'GATES');
      expect(body).toHaveProperty('sourceLocation', 'MOTCO');
      expect(body).toHaveProperty('priority', 'HIGH');
      expect(body).toHaveProperty('payload');
      expect(body).toHaveProperty('createdAt');
      expect(body).toHaveProperty('deliveryReport');
    });

    test('should return 404 for missing event (matches legacy)', async () => {
      const { handler } = require('../../src/functions/eventQuery');

      mockDynamoSend.mockResolvedValueOnce({ Item: null });

      const event = {
        pathParameters: { id: 'nonexistent' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(404);
      expect(body.error).toBe('Event not found');
    });
  });

  describe('GET /api/events — Event Listing', () => {
    test('should return count and events array (matches legacy)', async () => {
      const { handler } = require('../../src/functions/eventQuery');

      mockDynamoSend.mockResolvedValueOnce({
        Items: [
          {
            eventId: 'evt-001',
            type: 'MANIFEST_READY',
            tcn: 'TCN-001',
            sourceSystem: 'CMOS',
            sourceLocation: 'MOTCO',
            priority: 'HIGH',
            payload: {},
            createdAt: '2026-03-10T08:00:00Z',
            deliveryReport: {},
            status: 'PUBLISHED',
          },
        ],
      });

      const event = {
        pathParameters: null,
        queryStringParameters: { type: 'MANIFEST_READY', limit: '20' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body).toHaveProperty('count', 1);
      expect(body).toHaveProperty('events');
      expect(Array.isArray(body.events)).toBe(true);
    });
  });

  describe('POST /api/events/:id/retry — Event Retry', () => {
    test('should return eventId and retry status (similar to legacy)', async () => {
      const { handler } = require('../../src/functions/eventRetry');

      mockDynamoSend.mockResolvedValueOnce({
        Item: {
          eventId: 'evt-retry-001',
          type: 'MANIFEST_READY',
          tcn: 'TCN-001',
          sourceSystem: 'CMOS',
          sourceLocation: 'MOTCO',
          priority: 'HIGH',
          payload: {},
          createdAt: '2026-03-10T08:00:00Z',
          deliveryReport: { GATES: { status: 'FAILED' } },
        },
      });
      mockDynamoSend.mockResolvedValueOnce({}); // updateEventStatus

      const event = {
        pathParameters: { id: 'evt-retry-001' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body).toHaveProperty('eventId', 'evt-retry-001');
    });

    test('should return 404 for missing event (matches legacy)', async () => {
      const { handler } = require('../../src/functions/eventRetry');

      mockDynamoSend.mockResolvedValueOnce({ Item: null });

      const event = {
        pathParameters: { id: 'nonexistent' },
      };

      const result = await handler(event);

      expect(result.statusCode).toBe(404);
    });
  });

  describe('POST /api/subscribe — Subscriber Registration', () => {
    test('should return subscriberId and registration details (matches legacy)', async () => {
      const { handler } = require('../../src/functions/subscriberManagement');

      mockDynamoSend.mockResolvedValueOnce({}); // storeSubscriber

      const event = {
        httpMethod: 'POST',
        body: JSON.stringify({
          name: 'New Analytics Platform',
          endpoint: 'http://10.0.5.42:8080/notifications',
          eventTypes: ['SHIPMENT_DEPARTED', 'DIVERSION_ALERT'],
          timeout: 5000,
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(201);
      expect(body).toHaveProperty('subscriberId');
      expect(body).toHaveProperty('name', 'New Analytics Platform');
      expect(body).toHaveProperty('endpoint');
      expect(body).toHaveProperty('eventTypes');
      expect(body).toHaveProperty('message');
    });

    test('should return 400 for missing name and endpoint (matches legacy)', async () => {
      const { handler } = require('../../src/functions/subscriberManagement');

      const event = {
        httpMethod: 'POST',
        body: JSON.stringify({}),
      };

      const result = await handler(event);

      expect(result.statusCode).toBe(400);
    });
  });

  describe('DELETE /api/subscribe/:subscriberId — Subscriber Removal', () => {
    test('should return removal confirmation (similar to legacy)', async () => {
      const { handler } = require('../../src/functions/subscriberManagement');

      mockDynamoSend.mockResolvedValueOnce({
        Item: { subscriberId: 'sub-001', name: 'Old System' },
      });
      mockDynamoSend.mockResolvedValueOnce({}); // delete

      const event = {
        httpMethod: 'DELETE',
        pathParameters: { subscriberId: 'sub-001' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.message).toContain('Old System');
      expect(body.message).toContain('removed');
    });

    test('should return 404 for non-existent subscriber (matches legacy)', async () => {
      const { handler } = require('../../src/functions/subscriberManagement');

      mockDynamoSend.mockResolvedValueOnce({ Item: null });

      const event = {
        httpMethod: 'DELETE',
        pathParameters: { subscriberId: 'nonexistent' },
      };

      const result = await handler(event);

      expect(result.statusCode).toBe(404);
    });
  });

  describe('GET /api/health — Health Check', () => {
    test('should return health status with service info', async () => {
      const { handler } = require('../../src/functions/healthCheck');

      const result = await handler();
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body).toHaveProperty('status', 'OK');
      expect(body).toHaveProperty('service', 'MOTCO Notification Service');
      expect(body).toHaveProperty('version');
      expect(body).toHaveProperty('architecture');
    });
  });

  describe('All six notification types supported', () => {
    test('should support all legacy notification types', async () => {
      const { handler } = require('../../src/functions/eventIngestion');

      const legacyTypes = [
        { type: 'MANIFEST_READY', priority: 'HIGH' },
        { type: 'SHIPMENT_DEPARTED', priority: 'HIGH' },
        { type: 'SHIPMENT_DELAYED', priority: 'CRITICAL' },
        { type: 'RFID_SCAN_EVENT', priority: 'NORMAL' },
        { type: 'SUSTAINMENT_REQUEST', priority: 'HIGH' },
        { type: 'DIVERSION_ALERT', priority: 'CRITICAL' },
      ];

      for (const { type, priority } of legacyTypes) {
        mockDynamoSend.mockResolvedValueOnce({});
        mockSnsSend.mockResolvedValueOnce({ MessageId: `msg-${type}` });

        const event = {
          body: JSON.stringify({
            type,
            tcn: 'W25K1A0456789XA',
            sourceSystem: 'TEST',
          }),
        };

        const result = await handler(event);
        const body = JSON.parse(result.body);

        expect(result.statusCode).toBe(201);
        expect(body.type).toBe(type);
        expect(body.priority).toBe(priority);
      }
    });
  });
});
