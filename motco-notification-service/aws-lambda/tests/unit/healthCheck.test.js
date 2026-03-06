/**
 * Unit tests for the Health Check Lambda function.
 * Tests: GET /api/health
 */

const mockDynamoSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({ send: mockDynamoSend })),
  DescribeTableCommand: jest.fn().mockImplementation((params) => ({ ...params, _type: 'DescribeTable' })),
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

const { handler } = require('../../src/functions/healthCheck');

describe('Health Check Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('should return healthy status with DynamoDB info', async () => {
    mockDynamoSend.mockResolvedValueOnce({
      Table: {
        TableStatus: 'ACTIVE',
        ItemCount: 150,
      },
    });

    const result = await handler();
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.status).toBe('OK');
    expect(body.service).toBe('MOTCO Notification Service');
    expect(body.version).toBe('2.0.0');
    expect(body.architecture).toBe('AWS_LAMBDA / SNS_SQS / DYNAMODB');
    expect(body.dynamodb.status).toBe('ACTIVE');
    expect(body.dynamodb.approximateEventCount).toBe(150);
    expect(body.capabilities).toHaveLength(7);
  });

  test('should report DynamoDB error in health status', async () => {
    mockDynamoSend.mockRejectedValueOnce(new Error('Table not found'));

    const result = await handler();
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.status).toBe('OK');
    expect(body.dynamodb.status).toContain('ERROR');
    expect(body.dynamodb.status).toContain('Table not found');
  });

  test('should include all expected capabilities', async () => {
    mockDynamoSend.mockResolvedValueOnce({
      Table: { TableStatus: 'ACTIVE', ItemCount: 0 },
    });

    const result = await handler();
    const body = JSON.parse(result.body);

    const capabilities = body.capabilities;
    expect(capabilities).toContain('Event persistence in DynamoDB with 90-day TTL');
    expect(capabilities).toContain('SNS fan-out to all subscribed systems');
    expect(capabilities).toContain('SQS retry with exponential backoff');
    expect(capabilities).toContain('Dead letter queue for permanently failed deliveries');
    expect(capabilities).toContain('CloudWatch alerting on DLQ depth');
    expect(capabilities).toContain('Independent function deployment');
    expect(capabilities).toContain('Auto-scaling via Lambda concurrency');
  });

  test('should include CORS headers', async () => {
    mockDynamoSend.mockResolvedValueOnce({
      Table: { TableStatus: 'ACTIVE', ItemCount: 0 },
    });

    const result = await handler();

    expect(result.headers['Content-Type']).toBe('application/json');
    expect(result.headers['Access-Control-Allow-Origin']).toBe('*');
  });
});
