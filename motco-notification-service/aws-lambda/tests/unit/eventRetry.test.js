/**
 * Unit tests for the Event Retry Lambda function.
 * Tests: POST /api/events/:id/retry
 */

const mockDynamoSend = jest.fn();
const mockSnsSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
  },
  PutCommand: jest.fn(),
  GetCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Get' })),
  QueryCommand: jest.fn(),
  UpdateCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Update' })),
  DeleteCommand: jest.fn(),
  ScanCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: mockSnsSend })),
  PublishCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Publish' })),
}));

const { handler } = require('../../src/functions/eventRetry');

describe('Event Retry Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('should successfully retry an event by republishing to SNS', async () => {
    const mockEvent = {
      eventId: 'evt-001',
      type: 'MANIFEST_READY',
      tcn: 'W25K1A0456789XA',
      sourceSystem: 'CMOS',
      sourceLocation: 'MOTCO_PIER2',
      priority: 'HIGH',
      payload: { vesselName: 'USNS Watkins' },
      createdAt: '2026-03-10T08:00:00Z',
      deliveryReport: {
        GATES: { status: 'FAILED', error: 'Connection refused' },
      },
    };

    // First call: getEvent (GetCommand)
    mockDynamoSend.mockResolvedValueOnce({ Item: mockEvent });
    // Second call: updateEventStatus (UpdateCommand)
    mockDynamoSend.mockResolvedValueOnce({});

    mockSnsSend.mockResolvedValueOnce({ MessageId: 'retry-msg-001' });

    const event = {
      pathParameters: { id: 'evt-001' },
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.eventId).toBe('evt-001');
    expect(body.status).toBe('RETRIED');
    expect(body.delivery.method).toBe('SNS_FANOUT');
    expect(body.delivery.messageId).toBe('retry-msg-001');
  });

  test('should return 404 for non-existent event', async () => {
    mockDynamoSend.mockResolvedValueOnce({ Item: null });

    const event = {
      pathParameters: { id: 'nonexistent-id' },
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(404);
    expect(body.error).toBe('Event not found');
  });

  test('should return 400 when event ID is missing', async () => {
    const event = {
      pathParameters: {},
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.error).toBe('Event ID is required');
  });

  test('should handle missing pathParameters gracefully', async () => {
    const event = {};

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.error).toBe('Event ID is required');
  });

  test('should return 500 on SNS publish error', async () => {
    const mockEvent = {
      eventId: 'evt-002',
      type: 'SHIPMENT_DEPARTED',
      tcn: 'TCN-002',
      sourceSystem: 'GATES',
      sourceLocation: 'MOTCO',
      priority: 'HIGH',
      payload: {},
      createdAt: '2026-03-10T09:00:00Z',
    };

    mockDynamoSend.mockResolvedValueOnce({ Item: mockEvent });
    mockSnsSend.mockRejectedValueOnce(new Error('SNS publish failed'));

    const event = {
      pathParameters: { id: 'evt-002' },
    };

    const result = await handler(event);

    expect(result.statusCode).toBe(500);
  });

  test('should retry a CRITICAL priority event', async () => {
    const mockEvent = {
      eventId: 'evt-003',
      type: 'DIVERSION_ALERT',
      tcn: 'TCN-003',
      sourceSystem: 'USTRANSCOM_J3',
      sourceLocation: 'SCOTT_AFB',
      priority: 'CRITICAL',
      payload: { diversionReason: 'CONTESTED_PORT' },
      createdAt: '2026-03-22T03:45:00Z',
    };

    mockDynamoSend.mockResolvedValueOnce({ Item: mockEvent });
    mockDynamoSend.mockResolvedValueOnce({});
    mockSnsSend.mockResolvedValueOnce({ MessageId: 'retry-msg-003' });

    const event = {
      pathParameters: { id: 'evt-003' },
    };

    const result = await handler(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.eventId).toBe('evt-003');
    expect(body.status).toBe('RETRIED');
  });
});
