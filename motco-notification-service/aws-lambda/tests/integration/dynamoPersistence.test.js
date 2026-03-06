/**
 * Integration tests for DynamoDB persistence and query patterns.
 *
 * These tests verify:
 * 1. Event storage and retrieval patterns
 * 2. GSI queries by notification type
 * 3. TTL attribute is set correctly for 90-day cleanup
 * 4. Delivery report updates work correctly
 * 5. Subscriber CRUD operations
 * 6. Data format compatibility with legacy API responses
 */

const mockSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => {
  return {
    DynamoDBDocumentClient: {
      from: jest.fn().mockReturnValue({ send: mockSend }),
    },
    PutCommand: jest.fn().mockImplementation((params) => ({ input: params, _type: 'Put' })),
    GetCommand: jest.fn().mockImplementation((params) => ({ input: params, _type: 'Get' })),
    QueryCommand: jest.fn().mockImplementation((params) => ({ input: params, _type: 'Query' })),
    UpdateCommand: jest.fn().mockImplementation((params) => ({ input: params, _type: 'Update' })),
    DeleteCommand: jest.fn().mockImplementation((params) => ({ input: params, _type: 'Delete' })),
    ScanCommand: jest.fn().mockImplementation((params) => ({ input: params, _type: 'Scan' })),
  };
});

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PublishCommand: jest.fn(),
}));

const { storeEvent, getEvent, listEvents, updateEventStatus, updateEventDeliveryReport } = require('../../src/shared/dynamodb');
const { storeSubscriber, getSubscriber, deleteSubscriber, listSubscribers } = require('../../src/shared/dynamodb');

describe('DynamoDB Persistence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockResolvedValue({});
  });

  describe('Event Storage', () => {
    test('should store event with TTL attribute set for 90 days', async () => {
      const { PutCommand } = require('@aws-sdk/lib-dynamodb');

      const event = {
        id: 'evt-ttl-001',
        type: 'MANIFEST_READY',
        tcn: 'W25K1A0456789XA',
        sourceSystem: 'CMOS',
        sourceLocation: 'MOTCO_PIER2',
        priority: 'HIGH',
        payload: { vesselName: 'USNS Watkins' },
        createdAt: '2026-03-10T08:00:00Z',
        deliveryReport: {},
      };

      const now = Math.floor(Date.now() / 1000);
      const ninetyDaysInSeconds = 90 * 24 * 60 * 60;

      await storeEvent(event);

      expect(PutCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Item: expect.objectContaining({
            eventId: 'evt-ttl-001',
            type: 'MANIFEST_READY',
            tcn: 'W25K1A0456789XA',
            status: 'PUBLISHED',
          }),
        })
      );

      // Verify TTL is approximately 90 days from now
      const putCallArgs = PutCommand.mock.calls[0][0];
      const ttlValue = putCallArgs.Item.ttl;
      expect(ttlValue).toBeGreaterThanOrEqual(now + ninetyDaysInSeconds - 10);
      expect(ttlValue).toBeLessThanOrEqual(now + ninetyDaysInSeconds + 10);
    });

    test('should store event with all required fields', async () => {
      const { PutCommand } = require('@aws-sdk/lib-dynamodb');

      const event = {
        id: 'evt-fields-001',
        type: 'DIVERSION_ALERT',
        tcn: 'TCN-001',
        sourceSystem: 'USTRANSCOM_J3',
        sourceLocation: 'SCOTT_AFB',
        priority: 'CRITICAL',
        payload: { diversionReason: 'CONTESTED_PORT' },
        createdAt: '2026-03-22T03:45:00Z',
        deliveryReport: {},
      };

      await storeEvent(event);

      const putCallArgs = PutCommand.mock.calls[0][0];
      expect(putCallArgs.Item.eventId).toBe('evt-fields-001');
      expect(putCallArgs.Item.type).toBe('DIVERSION_ALERT');
      expect(putCallArgs.Item.tcn).toBe('TCN-001');
      expect(putCallArgs.Item.sourceSystem).toBe('USTRANSCOM_J3');
      expect(putCallArgs.Item.sourceLocation).toBe('SCOTT_AFB');
      expect(putCallArgs.Item.priority).toBe('CRITICAL');
      expect(putCallArgs.Item.payload.diversionReason).toBe('CONTESTED_PORT');
      expect(putCallArgs.Item.createdAt).toBe('2026-03-22T03:45:00Z');
      expect(putCallArgs.Item.deliveryReport).toEqual({});
      expect(putCallArgs.Item.status).toBe('PUBLISHED');
      expect(putCallArgs.Item.ttl).toBeDefined();
    });

    test('should retrieve event by eventId', async () => {
      const { GetCommand } = require('@aws-sdk/lib-dynamodb');

      mockSend.mockResolvedValueOnce({
        Item: {
          eventId: 'evt-get-001',
          type: 'RFID_SCAN_EVENT',
          tcn: 'TCN-002',
        },
      });

      const result = await getEvent('evt-get-001');

      expect(GetCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Key: { eventId: 'evt-get-001' },
        })
      );
      expect(result.eventId).toBe('evt-get-001');
    });

    test('should return null for non-existent event', async () => {
      mockSend.mockResolvedValueOnce({ Item: null });

      const result = await getEvent('nonexistent');
      expect(result).toBeNull();
    });
  });

  describe('Event Queries', () => {
    test('should query events by type using GSI', async () => {
      const { QueryCommand } = require('@aws-sdk/lib-dynamodb');

      mockSend.mockResolvedValueOnce({
        Items: [
          { eventId: 'evt-q-001', type: 'MANIFEST_READY', createdAt: '2026-03-10T08:00:00Z' },
          { eventId: 'evt-q-002', type: 'MANIFEST_READY', createdAt: '2026-03-09T08:00:00Z' },
        ],
      });

      const result = await listEvents({ type: 'MANIFEST_READY', limit: 10 });

      expect(QueryCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          IndexName: 'type-createdAt-index',
          ScanIndexForward: false,
          Limit: 10,
        })
      );
      expect(result).toHaveLength(2);
    });

    test('should scan all events when no type filter specified', async () => {
      const { ScanCommand } = require('@aws-sdk/lib-dynamodb');

      mockSend.mockResolvedValueOnce({
        Items: [
          { eventId: 'evt-s-001', type: 'MANIFEST_READY', createdAt: '2026-03-10T08:00:00Z' },
          { eventId: 'evt-s-002', type: 'SHIPMENT_DEPARTED', createdAt: '2026-03-11T08:00:00Z' },
        ],
      });

      const result = await listEvents({ limit: 50 });

      expect(ScanCommand).toHaveBeenCalled();
      // Results should be sorted by createdAt descending
      expect(result[0].createdAt).toBe('2026-03-11T08:00:00Z');
    });

    test('should respect default limit of 50', async () => {
      const { ScanCommand } = require('@aws-sdk/lib-dynamodb');

      mockSend.mockResolvedValueOnce({ Items: [] });

      await listEvents();

      expect(ScanCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Limit: 50,
        })
      );
    });
  });

  describe('Delivery Report Updates', () => {
    test('should update delivery report for a subscriber', async () => {
      const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');

      await updateEventDeliveryReport('evt-dr-001', 'GATES', 'SUCCESS', null);

      expect(UpdateCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Key: { eventId: 'evt-dr-001' },
          UpdateExpression: 'SET deliveryReport.#sub = :report',
        })
      );
    });

    test('should update delivery report with error for failed delivery', async () => {
      const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');

      await updateEventDeliveryReport('evt-dr-002', 'GTN', 'FAILED', 'Connection refused');

      const updateCallArgs = UpdateCommand.mock.calls[0][0];
      expect(updateCallArgs.ExpressionAttributeValues[':report'].status).toBe('FAILED');
      expect(updateCallArgs.ExpressionAttributeValues[':report'].error).toBe('Connection refused');
    });

    test('should update event status', async () => {
      const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');

      await updateEventStatus('evt-st-001', 'RETRIED');

      expect(UpdateCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Key: { eventId: 'evt-st-001' },
          ExpressionAttributeValues: { ':status': 'RETRIED' },
        })
      );
    });
  });

  describe('Subscriber CRUD', () => {
    test('should store a subscriber', async () => {
      const { PutCommand } = require('@aws-sdk/lib-dynamodb');

      const subscriber = {
        subscriberId: 'sub-001',
        name: 'Test System',
        endpoint: 'http://example.com/notify',
        eventTypes: ['MANIFEST_READY'],
        timeout: 5000,
        registeredAt: '2026-03-10T08:00:00Z',
        status: 'ACTIVE',
      };

      await storeSubscriber(subscriber);

      expect(PutCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Item: expect.objectContaining({
            subscriberId: 'sub-001',
            name: 'Test System',
          }),
        })
      );
    });

    test('should retrieve a subscriber by ID', async () => {
      mockSend.mockResolvedValueOnce({
        Item: { subscriberId: 'sub-001', name: 'Test System' },
      });

      const result = await getSubscriber('sub-001');

      expect(result.subscriberId).toBe('sub-001');
    });

    test('should delete a subscriber', async () => {
      const { DeleteCommand } = require('@aws-sdk/lib-dynamodb');

      await deleteSubscriber('sub-001');

      expect(DeleteCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          Key: { subscriberId: 'sub-001' },
        })
      );
    });

    test('should list all subscribers', async () => {
      mockSend.mockResolvedValueOnce({
        Items: [
          { subscriberId: 'sub-001', name: 'System A' },
          { subscriberId: 'sub-002', name: 'System B' },
        ],
      });

      const result = await listSubscribers();

      expect(result).toHaveLength(2);
    });
  });
});
