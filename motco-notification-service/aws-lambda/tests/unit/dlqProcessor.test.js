/**
 * Unit tests for the DLQ Processor Lambda function.
 * Tests: Dead letter queue processing and alerting
 */

const mockDynamoSend = jest.fn();
const mockCloudwatchSend = jest.fn();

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

jest.mock('@aws-sdk/client-cloudwatch', () => ({
  CloudWatchClient: jest.fn().mockImplementation(() => ({ send: mockCloudwatchSend })),
  PutMetricDataCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'PutMetricData' })),
}));

process.env.SUBSCRIBER_ID = 'GATES';

const { handler } = require('../../src/functions/dlqProcessor');

describe('DLQ Processor Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({});
    mockCloudwatchSend.mockResolvedValue({});
  });

  test('should process a DLQ message and mark as permanently failed', async () => {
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

    const sqsEvent = {
      Records: [
        {
          body: JSON.stringify({
            Message: JSON.stringify(notificationEvent),
          }),
        },
      ],
    };

    const result = await handler(sqsEvent);

    expect(result.results).toHaveLength(1);
    expect(result.results[0].eventId).toBe('evt-001');
    expect(result.results[0].subscriberId).toBe('GATES');
    expect(result.results[0].status).toBe('PERMANENTLY_FAILED');

    // Verify DynamoDB update was called
    expect(mockDynamoSend).toHaveBeenCalledTimes(1);

    // Verify CloudWatch metric was published
    expect(mockCloudwatchSend).toHaveBeenCalledTimes(1);
  });

  test('should process multiple DLQ messages', async () => {
    const events = [
      {
        eventId: 'evt-001',
        type: 'MANIFEST_READY',
        tcn: 'TCN-001',
        sourceSystem: 'CMOS',
        sourceLocation: 'MOTCO',
        priority: 'HIGH',
        payload: {},
        createdAt: '2026-03-10T08:00:00Z',
      },
      {
        eventId: 'evt-002',
        type: 'DIVERSION_ALERT',
        tcn: 'TCN-002',
        sourceSystem: 'USTRANSCOM',
        sourceLocation: 'SCOTT_AFB',
        priority: 'CRITICAL',
        payload: {},
        createdAt: '2026-03-10T09:00:00Z',
      },
    ];

    const sqsEvent = {
      Records: events.map((evt) => ({
        body: JSON.stringify({
          Message: JSON.stringify(evt),
        }),
      })),
    };

    const result = await handler(sqsEvent);

    expect(result.results).toHaveLength(2);
    expect(result.results[0].status).toBe('PERMANENTLY_FAILED');
    expect(result.results[1].status).toBe('PERMANENTLY_FAILED');

    // DynamoDB updated for each event
    expect(mockDynamoSend).toHaveBeenCalledTimes(2);
    // CloudWatch metric published for each event
    expect(mockCloudwatchSend).toHaveBeenCalledTimes(2);
  });

  test('should handle malformed DLQ messages gracefully', async () => {
    const sqsEvent = {
      Records: [
        {
          body: 'this is not valid json at all',
        },
      ],
    };

    const result = await handler(sqsEvent);

    expect(result.results).toHaveLength(1);
    expect(result.results[0].status).toBe('PROCESSING_ERROR');
    expect(result.results[0].error).toBeDefined();
  });

  test('should still publish CloudWatch metric on parse error', async () => {
    const sqsEvent = {
      Records: [
        {
          body: 'invalid json',
        },
      ],
    };

    await handler(sqsEvent);

    // Should attempt to publish metric even on error
    expect(mockCloudwatchSend).toHaveBeenCalled();
  });

  test('should handle DynamoDB update failure gracefully', async () => {
    mockDynamoSend.mockRejectedValueOnce(new Error('DynamoDB update failed'));

    const sqsEvent = {
      Records: [
        {
          body: JSON.stringify({
            Message: JSON.stringify({
              eventId: 'evt-003',
              type: 'SHIPMENT_DELAYED',
              tcn: 'TCN-003',
              sourceSystem: 'DTTS',
              sourceLocation: 'PACIFIC',
              priority: 'CRITICAL',
              payload: {},
              createdAt: '2026-03-10T10:00:00Z',
            }),
          }),
        },
      ],
    };

    // Should not throw even if DynamoDB fails
    const result = await handler(sqsEvent);
    expect(result.results).toHaveLength(1);
    // The error handling catches the DynamoDB error and still processes
    expect(result.results[0].status).toBe('PROCESSING_ERROR');
  });

  test('should include subscriber ID in CloudWatch metric dimensions', async () => {
    const { PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');

    const sqsEvent = {
      Records: [
        {
          body: JSON.stringify({
            Message: JSON.stringify({
              eventId: 'evt-004',
              type: 'RFID_SCAN_EVENT',
              tcn: 'TCN-004',
              sourceSystem: 'RFID',
              sourceLocation: 'MOTCO',
              priority: 'NORMAL',
              payload: {},
              createdAt: '2026-03-10T11:00:00Z',
            }),
          }),
        },
      ],
    };

    await handler(sqsEvent);

    expect(PutMetricDataCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        Namespace: 'MOTCO/NotificationService',
        MetricData: expect.arrayContaining([
          expect.objectContaining({
            MetricName: 'DLQMessageCount',
            Value: 1,
            Dimensions: expect.arrayContaining([
              expect.objectContaining({
                Name: 'SubscriberId',
                Value: 'GATES',
              }),
            ]),
          }),
        ]),
      })
    );
  });
});
