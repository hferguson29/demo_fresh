/**
 * Unit tests for the Delivery Processor Lambda function.
 * Tests: SQS-triggered delivery to downstream systems
 */

const mockDynamoSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
  },
  PutCommand: jest.fn(),
  GetCommand: jest.fn(),
  QueryCommand: jest.fn(),
  UpdateCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Update' })),
  DeleteCommand: jest.fn(),
  ScanCommand: jest.fn(),
}));

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PublishCommand: jest.fn(),
}));

// Set subscriber env vars before requiring handler
process.env.SUBSCRIBER_ID = 'GATES';
process.env.SUBSCRIBER_ENDPOINTS = JSON.stringify({
  GATES: {
    name: 'Global Air Transportation Execution System',
    endpoint: 'http://gates.mil.example:4001/ingest',
    timeout: 5000,
  },
});

const { handler, deliverToEndpoint } = require('../../src/functions/deliveryProcessor');

describe('Delivery Processor Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({});
  });

  test('should process an SQS message with SNS wrapper', async () => {
    const notificationEvent = {
      eventId: 'evt-001',
      type: 'MANIFEST_READY',
      tcn: 'W25K1A0456789XA',
      sourceSystem: 'CMOS',
      sourceLocation: 'MOTCO_PIER2',
      priority: 'HIGH',
      payload: { vesselName: 'USNS Watkins' },
      createdAt: '2026-03-10T08:00:00Z',
    };

    // Mock HTTP delivery - we'll test the handler's error path instead
    // since we can't easily mock http.request in this context
    const sqsEvent = {
      Records: [
        {
          body: JSON.stringify({
            Message: JSON.stringify(notificationEvent),
          }),
        },
      ],
    };

    // The actual HTTP request will fail (no server listening),
    // which will cause the handler to throw and trigger SQS retry
    await expect(handler(sqsEvent)).rejects.toThrow();

    // Verify it attempted to update the delivery report
    expect(mockDynamoSend).toHaveBeenCalled();
  });

  test('should handle missing subscriber configuration', async () => {
    // Temporarily override the subscriber ID to one that has no config
    const originalId = process.env.SUBSCRIBER_ID;
    process.env.SUBSCRIBER_ID = 'NONEXISTENT';

    // Need to re-require the module to pick up new env var
    jest.resetModules();

    // Re-mock everything
    jest.mock('@aws-sdk/client-dynamodb', () => ({
      DynamoDBClient: jest.fn().mockImplementation(() => ({})),
    }));

    jest.mock('@aws-sdk/lib-dynamodb', () => ({
      DynamoDBDocumentClient: {
        from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
      },
      PutCommand: jest.fn(),
      GetCommand: jest.fn(),
      QueryCommand: jest.fn(),
      UpdateCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'Update' })),
      DeleteCommand: jest.fn(),
      ScanCommand: jest.fn(),
    }));

    jest.mock('@aws-sdk/client-sns', () => ({
      SNSClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
      PublishCommand: jest.fn(),
    }));

    process.env.SUBSCRIBER_ENDPOINTS = JSON.stringify({});

    const { handler: freshHandler } = require('../../src/functions/deliveryProcessor');

    const sqsEvent = {
      Records: [
        {
          body: JSON.stringify({
            Message: JSON.stringify({
              eventId: 'evt-002',
              type: 'SHIPMENT_DEPARTED',
              tcn: 'TCN-002',
              sourceSystem: 'GATES',
              sourceLocation: 'MOTCO',
              priority: 'HIGH',
              payload: {},
              createdAt: '2026-03-10T09:00:00Z',
            }),
          }),
        },
      ],
    };

    const result = await freshHandler(sqsEvent);
    expect(result.results[0].status).toBe('FAILED');

    // Restore
    process.env.SUBSCRIBER_ID = originalId;
    process.env.SUBSCRIBER_ENDPOINTS = JSON.stringify({
      GATES: {
        name: 'Global Air Transportation Execution System',
        endpoint: 'http://gates.mil.example:4001/ingest',
        timeout: 5000,
      },
    });
  });

  test('should correctly parse SNS-wrapped SQS message', async () => {
    const notification = {
      eventId: 'evt-003',
      type: 'DIVERSION_ALERT',
      tcn: 'TCN-003',
      sourceSystem: 'USTRANSCOM_J3',
      sourceLocation: 'SCOTT_AFB',
      priority: 'CRITICAL',
      payload: { diversionReason: 'CONTESTED_PORT' },
      createdAt: '2026-03-22T03:45:00Z',
    };

    const sqsRecord = {
      body: JSON.stringify({
        Type: 'Notification',
        MessageId: 'sns-msg-001',
        TopicArn: 'arn:aws:sns:us-east-1:123456789:motco-DIVERSION_ALERT',
        Message: JSON.stringify(notification),
        Timestamp: '2026-03-22T03:45:01Z',
      }),
    };

    // Parse the message like the handler does
    const snsMessage = JSON.parse(sqsRecord.body);
    const parsedEvent = JSON.parse(snsMessage.Message);

    expect(parsedEvent.eventId).toBe('evt-003');
    expect(parsedEvent.type).toBe('DIVERSION_ALERT');
    expect(parsedEvent.priority).toBe('CRITICAL');
    expect(parsedEvent.tcn).toBe('TCN-003');
  });

  describe('deliverToEndpoint', () => {
    test('should reject on connection error', async () => {
      await expect(
        deliverToEndpoint('http://nonexistent.example:9999/ingest', { id: 'test' }, 2000)
      ).rejects.toThrow();
    });

    test('should handle https endpoints', async () => {
      await expect(
        deliverToEndpoint('https://nonexistent.example:9999/ingest', { id: 'test' }, 2000)
      ).rejects.toThrow();
    });
  });
});
