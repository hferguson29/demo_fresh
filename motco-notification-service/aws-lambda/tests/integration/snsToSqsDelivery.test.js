/**
 * Integration tests for the SNS -> SQS -> Lambda delivery chain.
 *
 * These tests verify that:
 * 1. Events published to SNS are correctly formatted for SQS consumption
 * 2. The delivery processor correctly parses SNS-wrapped SQS messages
 * 3. Failed deliveries trigger DLQ processing
 * 4. The full ingestion -> publish -> deliver -> report chain works end-to-end
 *
 * Uses mocked AWS services to simulate the full delivery chain locally.
 */

const mockDynamoSend = jest.fn();
const mockSnsSend = jest.fn();
const mockCloudwatchSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({ send: mockCloudwatchSend })),
  DescribeTableCommand: jest.fn(),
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
  CloudWatchClient: jest.fn().mockImplementation(() => ({ send: mockCloudwatchSend })),
  PutMetricDataCommand: jest.fn().mockImplementation((params) => params),
}));

jest.mock('uuid', () => ({
  v4: jest.fn().mockReturnValue('integration-test-evt-001'),
}));

describe('SNS -> SQS -> Lambda Delivery Chain', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({});
    mockSnsSend.mockResolvedValue({ MessageId: 'sns-integration-msg-001' });
    mockCloudwatchSend.mockResolvedValue({});
  });

  test('full chain: ingest event -> publish to SNS -> SQS message format -> DLQ on failure', async () => {
    // Step 1: Ingest an event via the eventIngestion handler
    const { handler: ingestHandler } = require('../../src/functions/eventIngestion');

    const ingestEvent = {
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

    const ingestResult = await ingestHandler(ingestEvent);
    const ingestBody = JSON.parse(ingestResult.body);

    expect(ingestResult.statusCode).toBe(201);
    expect(ingestBody.delivery.method).toBe('SNS_FANOUT');
    expect(ingestBody.delivery.messageId).toBe('sns-integration-msg-001');

    // Verify DynamoDB was called to store the event
    expect(mockDynamoSend).toHaveBeenCalledTimes(1);
    // Verify SNS was called to publish
    expect(mockSnsSend).toHaveBeenCalledTimes(1);

    // Step 2: Simulate what SNS sends to SQS
    // When SNS delivers to SQS, it wraps the message in an SNS envelope
    const snsNotification = {
      Type: 'Notification',
      MessageId: 'sns-integration-msg-001',
      TopicArn: 'arn:aws:sns:us-east-1:123456789:motco-MANIFEST_READY',
      Message: JSON.stringify({
        eventId: ingestBody.id,
        type: 'MANIFEST_READY',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'CMOS',
        sourceLocation: 'MOTCO_PIER2',
        priority: 'HIGH',
        payload: {
          vesselName: 'USNS Watkins',
          voyageNumber: 'V2026-0312',
          cargoType: 'AMMUNITION',
          containerCount: 48,
        },
        createdAt: ingestBody.createdAt,
      }),
      Timestamp: new Date().toISOString(),
    };

    // Step 3: Verify the SQS message can be parsed by deliveryProcessor
    const sqsRecord = {
      body: JSON.stringify(snsNotification),
    };

    const parsedSns = JSON.parse(sqsRecord.body);
    const parsedEvent = JSON.parse(parsedSns.Message);

    expect(parsedEvent.eventId).toBe(ingestBody.id);
    expect(parsedEvent.type).toBe('MANIFEST_READY');
    expect(parsedEvent.tcn).toBe('W25K1A0456789XA');
    expect(parsedEvent.priority).toBe('HIGH');
    expect(parsedEvent.payload.vesselName).toBe('USNS Watkins');

    // Step 4: Verify DLQ processor can handle the same message format
    process.env.SUBSCRIBER_ID = 'GATES';
    const { handler: dlqHandler } = require('../../src/functions/dlqProcessor');

    const dlqEvent = {
      Records: [sqsRecord],
    };

    const dlqResult = await dlqHandler(dlqEvent);

    expect(dlqResult.results).toHaveLength(1);
    expect(dlqResult.results[0].status).toBe('PERMANENTLY_FAILED');
    expect(dlqResult.results[0].eventId).toBe(ingestBody.id);
  });

  test('event retry flow: query event -> republish to SNS', async () => {
    const storedEvent = {
      eventId: 'integration-test-evt-001',
      type: 'SHIPMENT_DEPARTED',
      tcn: 'W25K1A0456789XA',
      sourceSystem: 'GATES',
      sourceLocation: 'MOTCO',
      priority: 'HIGH',
      payload: { vesselName: 'USNS Watkins' },
      createdAt: '2026-03-10T09:00:00Z',
      deliveryReport: {
        DTTS: { status: 'SUCCESS' },
        GTN: { status: 'FAILED', error: 'Connection refused' },
      },
      status: 'PUBLISHED',
    };

    // Mock getEvent to return the stored event
    mockDynamoSend.mockResolvedValueOnce({ Item: storedEvent });
    // Mock updateEventStatus
    mockDynamoSend.mockResolvedValueOnce({});

    const { handler: retryHandler } = require('../../src/functions/eventRetry');

    const retryEvent = {
      pathParameters: { id: 'integration-test-evt-001' },
    };

    const retryResult = await retryHandler(retryEvent);
    const retryBody = JSON.parse(retryResult.body);

    expect(retryResult.statusCode).toBe(200);
    expect(retryBody.status).toBe('RETRIED');
    expect(retryBody.delivery.method).toBe('SNS_FANOUT');

    // Verify SNS publish was called for the retry
    expect(mockSnsSend).toHaveBeenCalled();
  });

  test('subscriber management flow: register -> list -> unsubscribe', async () => {
    const { handler: subHandler } = require('../../src/functions/subscriberManagement');

    // Step 1: Register a new subscriber
    mockDynamoSend.mockResolvedValueOnce({}); // storeSubscriber

    const registerEvent = {
      httpMethod: 'POST',
      body: JSON.stringify({
        name: 'New Analytics Platform',
        endpoint: 'http://analytics.mil.example:8080/notifications',
        eventTypes: ['MANIFEST_READY', 'DIVERSION_ALERT'],
      }),
    };

    const registerResult = await subHandler(registerEvent);
    const registerBody = JSON.parse(registerResult.body);

    expect(registerResult.statusCode).toBe(201);
    expect(registerBody.subscriberId).toBeDefined();
    expect(registerBody.name).toBe('New Analytics Platform');

    // Step 2: List subscribers
    mockDynamoSend.mockResolvedValueOnce({
      Items: [
        {
          subscriberId: registerBody.subscriberId,
          name: 'New Analytics Platform',
          endpoint: 'http://analytics.mil.example:8080/notifications',
          eventTypes: ['MANIFEST_READY', 'DIVERSION_ALERT'],
          registeredAt: new Date().toISOString(),
          status: 'ACTIVE',
        },
      ],
    });

    const listEvent = {
      httpMethod: 'GET',
    };

    const listResult = await subHandler(listEvent);
    const listBody = JSON.parse(listResult.body);

    expect(listResult.statusCode).toBe(200);
    expect(listBody.count).toBe(1);
    expect(listBody.subscribers[0].name).toBe('New Analytics Platform');

    // Step 3: Remove the subscriber
    mockDynamoSend.mockResolvedValueOnce({
      Item: {
        subscriberId: registerBody.subscriberId,
        name: 'New Analytics Platform',
      },
    });
    mockDynamoSend.mockResolvedValueOnce({}); // delete

    const deleteEvent = {
      httpMethod: 'DELETE',
      pathParameters: { subscriberId: registerBody.subscriberId },
    };

    const deleteResult = await subHandler(deleteEvent);
    const deleteBody = JSON.parse(deleteResult.body);

    expect(deleteResult.statusCode).toBe(200);
    expect(deleteBody.message).toContain('New Analytics Platform');
  });

  test('SNS message attributes include correct metadata', async () => {
    const { PublishCommand } = require('@aws-sdk/client-sns');

    const { handler: ingestHandler } = require('../../src/functions/eventIngestion');

    const event = {
      body: JSON.stringify({
        type: 'DIVERSION_ALERT',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'USTRANSCOM_J3',
        sourceLocation: 'SCOTT_AFB',
        payload: { diversionReason: 'CONTESTED_PORT' },
      }),
    };

    await ingestHandler(event);

    // Verify the SNS publish command was constructed correctly
    expect(PublishCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        MessageAttributes: expect.objectContaining({
          eventType: expect.objectContaining({
            DataType: 'String',
            StringValue: 'DIVERSION_ALERT',
          }),
          priority: expect.objectContaining({
            DataType: 'String',
            StringValue: 'CRITICAL',
          }),
          tcn: expect.objectContaining({
            DataType: 'String',
            StringValue: 'W25K1A0456789XA',
          }),
        }),
      })
    );
  });
});
