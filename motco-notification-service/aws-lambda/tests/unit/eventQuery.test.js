/**
 * Unit tests for the Event Query Lambda function.
 * Tests: GET /api/events/:id, GET /api/events
 */

// Mock DynamoDB
const mockSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockSend }),
  },
  PutCommand: jest.fn(),
  GetCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Get' })),
  QueryCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Query' })),
  UpdateCommand: jest.fn(),
  DeleteCommand: jest.fn(),
  ScanCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Scan' })),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PublishCommand: jest.fn(),
}));

const { handler } = require('../../src/functions/eventQuery');

describe('Event Query Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/events/:id', () => {
    test('should return a specific event by ID', async () => {
      const mockEvent = {
        eventId: 'evt-001',
        type: 'MANIFEST_READY',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'CMOS',
        sourceLocation: 'MOTCO_PIER2',
        priority: 'HIGH',
        payload: { vesselName: 'USNS Watkins' },
        createdAt: '2026-03-10T08:00:00Z',
        deliveryReport: {},
        status: 'PUBLISHED',
      };

      mockSend.mockResolvedValueOnce({ Item: mockEvent });

      const event = {
        pathParameters: { id: 'evt-001' },
        queryStringParameters: null,
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.id).toBe('evt-001');
      expect(body.type).toBe('MANIFEST_READY');
      expect(body.tcn).toBe('W25K1A0456789XA');
      expect(body.sourceSystem).toBe('CMOS');
      expect(body.priority).toBe('HIGH');
      expect(body.status).toBe('PUBLISHED');
    });

    test('should return 404 for non-existent event', async () => {
      mockSend.mockResolvedValueOnce({ Item: null });

      const event = {
        pathParameters: { id: 'nonexistent-id' },
        queryStringParameters: null,
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(404);
      expect(body.error).toBe('Event not found');
    });

    test('should return event with delivery report', async () => {
      const mockEvent = {
        eventId: 'evt-002',
        type: 'SHIPMENT_DEPARTED',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'GATES',
        sourceLocation: 'MOTCO',
        priority: 'HIGH',
        payload: {},
        createdAt: '2026-03-10T09:00:00Z',
        deliveryReport: {
          DTTS: { status: 'SUCCESS', timestamp: '2026-03-10T09:00:01Z' },
          GTN: { status: 'FAILED', timestamp: '2026-03-10T09:00:02Z', error: 'Timeout' },
        },
        status: 'PUBLISHED',
      };

      mockSend.mockResolvedValueOnce({ Item: mockEvent });

      const event = {
        pathParameters: { id: 'evt-002' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.deliveryReport.DTTS.status).toBe('SUCCESS');
      expect(body.deliveryReport.GTN.status).toBe('FAILED');
    });
  });

  describe('GET /api/events', () => {
    test('should list all events with default limit', async () => {
      const mockEvents = [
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
        {
          eventId: 'evt-002',
          type: 'SHIPMENT_DEPARTED',
          tcn: 'TCN-002',
          sourceSystem: 'GATES',
          sourceLocation: 'MOTCO',
          priority: 'HIGH',
          payload: {},
          createdAt: '2026-03-10T09:00:00Z',
          deliveryReport: {},
          status: 'PUBLISHED',
        },
      ];

      mockSend.mockResolvedValueOnce({ Items: mockEvents });

      const event = {
        pathParameters: null,
        queryStringParameters: null,
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.count).toBe(2);
      expect(body.events).toHaveLength(2);
      expect(body.events[0].id).toBe('evt-002'); // sorted by createdAt desc
    });

    test('should filter events by type using GSI', async () => {
      const mockEvents = [
        {
          eventId: 'evt-003',
          type: 'DIVERSION_ALERT',
          tcn: 'TCN-003',
          sourceSystem: 'USTRANSCOM',
          sourceLocation: 'SCOTT_AFB',
          priority: 'CRITICAL',
          payload: {},
          createdAt: '2026-03-10T10:00:00Z',
          deliveryReport: {},
          status: 'PUBLISHED',
        },
      ];

      mockSend.mockResolvedValueOnce({ Items: mockEvents });

      const event = {
        pathParameters: null,
        queryStringParameters: { type: 'DIVERSION_ALERT' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.count).toBe(1);
      expect(body.events[0].type).toBe('DIVERSION_ALERT');
    });

    test('should respect limit parameter', async () => {
      mockSend.mockResolvedValueOnce({ Items: [] });

      const event = {
        pathParameters: null,
        queryStringParameters: { limit: '5' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.count).toBe(0);
      expect(body.events).toEqual([]);
    });

    test('should return empty list when no events exist', async () => {
      mockSend.mockResolvedValueOnce({ Items: [] });

      const event = {
        pathParameters: null,
        queryStringParameters: null,
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.count).toBe(0);
      expect(body.events).toEqual([]);
    });
  });

  test('should return 500 on DynamoDB error', async () => {
    mockSend.mockRejectedValueOnce(new Error('DynamoDB connection failed'));

    const event = {
      pathParameters: { id: 'evt-001' },
    };

    const result = await handler(event);

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body).error).toBe('Internal server error');
  });
});
