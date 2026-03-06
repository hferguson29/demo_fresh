/**
 * Unit tests for the Subscriber Management Lambda function.
 * Tests: POST /api/subscribe, DELETE /api/subscribe/:subscriberId, GET /api/subscribe
 */

const mockSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockSend }),
  },
  PutCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Put' })),
  GetCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Get' })),
  QueryCommand: jest.fn(),
  UpdateCommand: jest.fn(),
  DeleteCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Delete' })),
  ScanCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Scan' })),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PublishCommand: jest.fn(),
}));

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('sub-test-001'),
}));

const { handler } = require('../../src/functions/subscriberManagement');

describe('Subscriber Management Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/subscribe', () => {
    test('should register a new subscriber', async () => {
      mockSend.mockResolvedValueOnce({}); // storeSubscriber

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
      expect(body.subscriberId).toBe('sub-test-001');
      expect(body.name).toBe('New Analytics Platform');
      expect(body.endpoint).toBe('http://10.0.5.42:8080/notifications');
      expect(body.eventTypes).toEqual(['SHIPMENT_DEPARTED', 'DIVERSION_ALERT']);
      expect(body.message).toContain('registered successfully');
    });

    test('should reject subscriber without name', async () => {
      const event = {
        httpMethod: 'POST',
        body: JSON.stringify({
          endpoint: 'http://example.com/notifications',
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(400);
      expect(body.details).toContain('name is required');
    });

    test('should reject subscriber without endpoint', async () => {
      const event = {
        httpMethod: 'POST',
        body: JSON.stringify({
          name: 'Test System',
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(400);
      expect(body.details).toContain('endpoint is required');
    });

    test('should reject subscriber with invalid event types', async () => {
      const event = {
        httpMethod: 'POST',
        body: JSON.stringify({
          name: 'Test System',
          endpoint: 'http://example.com',
          eventTypes: ['INVALID_TYPE'],
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(400);
      expect(body.details[0]).toContain('Invalid event types');
    });

    test('should default eventTypes to empty array', async () => {
      mockSend.mockResolvedValueOnce({});

      const event = {
        httpMethod: 'POST',
        body: JSON.stringify({
          name: 'Minimal Subscriber',
          endpoint: 'http://example.com',
        }),
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(201);
      expect(body.eventTypes).toEqual([]);
    });

    test('should accept subscriber with HTTP method in requestContext', async () => {
      mockSend.mockResolvedValueOnce({});

      const event = {
        requestContext: { http: { method: 'POST' } },
        body: JSON.stringify({
          name: 'Context Method Subscriber',
          endpoint: 'http://example.com',
        }),
      };

      const result = await handler(event);

      expect(result.statusCode).toBe(201);
    });
  });

  describe('DELETE /api/subscribe/:subscriberId', () => {
    test('should remove an existing subscriber', async () => {
      mockSend.mockResolvedValueOnce({
        Item: {
          subscriberId: 'sub-001',
          name: 'Old Analytics',
          endpoint: 'http://example.com',
        },
      });
      mockSend.mockResolvedValueOnce({}); // delete

      const event = {
        httpMethod: 'DELETE',
        pathParameters: { subscriberId: 'sub-001' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.message).toContain('Old Analytics');
      expect(body.message).toContain('removed');
    });

    test('should return 404 for non-existent subscriber', async () => {
      mockSend.mockResolvedValueOnce({ Item: null });

      const event = {
        httpMethod: 'DELETE',
        pathParameters: { subscriberId: 'nonexistent' },
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(404);
      expect(body.error).toBe('Subscriber not found');
    });

    test('should return 400 when subscriberId is missing', async () => {
      const event = {
        httpMethod: 'DELETE',
        pathParameters: {},
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(400);
      expect(body.error).toBe('Subscriber ID is required');
    });
  });

  describe('GET /api/subscribe', () => {
    test('should list all subscribers', async () => {
      const mockSubscribers = [
        {
          subscriberId: 'sub-001',
          name: 'Analytics Platform',
          endpoint: 'http://analytics.example.com',
          eventTypes: ['MANIFEST_READY'],
          registeredAt: '2026-03-10T08:00:00Z',
          status: 'ACTIVE',
        },
        {
          subscriberId: 'sub-002',
          name: 'Monitoring System',
          endpoint: 'http://monitor.example.com',
          eventTypes: ['DIVERSION_ALERT'],
          registeredAt: '2026-03-10T09:00:00Z',
          status: 'ACTIVE',
        },
      ];

      mockSend.mockResolvedValueOnce({ Items: mockSubscribers });

      const event = {
        httpMethod: 'GET',
        pathParameters: null,
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.count).toBe(2);
      expect(body.subscribers).toHaveLength(2);
      expect(body.subscribers[0].type).toBe('DYNAMIC');
      expect(body.subscribers[0].note).toContain('DynamoDB');
    });

    test('should return empty list when no subscribers exist', async () => {
      mockSend.mockResolvedValueOnce({ Items: [] });

      const event = {
        httpMethod: 'GET',
        pathParameters: null,
      };

      const result = await handler(event);
      const body = JSON.parse(result.body);

      expect(result.statusCode).toBe(200);
      expect(body.count).toBe(0);
      expect(body.subscribers).toEqual([]);
    });
  });

  test('should return 405 for unsupported HTTP methods', async () => {
    const event = {
      httpMethod: 'PUT',
      pathParameters: null,
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(405);
    expect(body.error).toContain('PUT');
  });

  test('should return 500 on DynamoDB error', async () => {
    mockSend.mockRejectedValueOnce(new Error('DynamoDB error'));

    const event = {
      httpMethod: 'GET',
    };

    const result = await handler(event);

    expect(result.statusCode).toBe(500);
  });
});
