# Devin Prompt — MOTCO Notification Service Migration

---

## THE PROMPT

```
Analyze the motco-notification-service repository. This is a legacy on-premise
Node.js/Express notification service used by USTRANSCOM to coordinate shipment
events across military logistics systems (CMOS, GATES, SMS, DTTS, GTN).

Read the README and all source files to understand the current architecture and
its problems: synchronous delivery, no retry logic, in-memory storage, hardcoded
subscribers, no fan-out capability.

Migrate this service to AWS Lambda with the following architecture:

1. API GATEWAY: Create an API Gateway that replicates the existing HTTP endpoints
   (POST /events, GET /events/:id, GET /events, POST /events/:id/retry, POST /subscribe,
   DELETE /subscribe/:subscriberId, GET /health).

2. SNS TOPICS: Create one SNS topic per notification type (MANIFEST_READY,
   SHIPMENT_DEPARTED, SHIPMENT_DELAYED, RFID_SCAN_EVENT, SUSTAINMENT_REQUEST,
   DIVERSION_ALERT) for event fan-out. Subscribers register to specific topics
   instead of being hardcoded.

3. SQS QUEUES: Create an SQS queue for each downstream system (GATES, SMS, GTN,
   DTTS, etc.) subscribed to the relevant SNS topics. Configure:
   - Visibility timeout: 60 seconds
   - Message retention: 14 days
   - Retry policy: 3 retries with exponential backoff
   - Dead letter queue for each subscriber queue (maxReceiveCount: 3)

4. DYNAMODB: Replace the in-memory event store with a DynamoDB table for event
   persistence. Table design:
   - Partition key: eventId
   - GSI on type + createdAt for querying by notification type
   - GSI on tcn for looking up events by Transportation Control Number
   - TTL attribute for automatic cleanup after 90 days

5. LAMBDA FUNCTIONS: Create individual Lambda functions for:
   - eventIngestion: Receives HTTP POST, validates, stores in DynamoDB, publishes to SNS
   - eventQuery: Handles GET requests for event retrieval and listing
   - eventRetry: Republishes failed events to SNS
   - subscriberManagement: Handles subscribe/unsubscribe (stored in DynamoDB)
   - deliveryProcessor: Triggered by SQS, delivers to downstream system endpoints
   - dlqProcessor: Triggered by DLQ, logs permanently failed deliveries and alerts

6. CLOUDFORMATION: Generate a complete CloudFormation template (or CDK) that defines
   all infrastructure: API Gateway, Lambda functions, SNS topics, SQS queues,
   DynamoDB tables, IAM roles, and CloudWatch alarms on DLQ depth.

7. TESTS: Write comprehensive tests:
   - Unit tests for each Lambda function
   - Integration tests verifying SNS->SQS->Lambda delivery chain
   - Test that failed deliveries land in DLQ correctly
   - Test DynamoDB persistence and query patterns
   - Test that the API Gateway endpoints match the legacy API behavior

Maintain full feature parity with the existing service while solving every
architecture problem documented in the README: add retry logic, event persistence,
fan-out via pub/sub, dead letter handling, and the ability to deploy functions
independently.
```

---

