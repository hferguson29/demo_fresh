# Devin Prompt — MOTCO Notification Service Migration

Use this as your prompt to Devin during the live demo. Copy/paste the entire
block below into the Devin chat after pointing it at the GitHub repo.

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

## WHAT TO NARRATE DURING THE DEMO

As Devin works, call out these moments to the interviewers:

1. **When Devin reads the codebase**: "Watch how Devin analyzes the existing code
   and maps every endpoint, every notification type, and every subscriber
   relationship before writing anything."

2. **When Devin creates the plan**: "This plan is editable — in a real engagement,
   your engineers would review this before Devin executes. Notice how it maps
   each legacy problem to a specific AWS service."

3. **When Devin creates SNS topics**: "This is the key architectural shift — from
   synchronous point-to-point HTTP calls to pub/sub fan-out. Adding a new
   consumer system no longer requires code changes."

4. **When Devin creates SQS queues with DLQ**: "This is what we don't have today.
   If GATES is temporarily down, the message waits in the queue and retries
   automatically. After 3 failures, it goes to a dead letter queue and triggers
   a CloudWatch alarm. At 0200 in a contested environment, that alarm is the
   difference between noticing a failure in minutes versus hours."

5. **When Devin creates DynamoDB table**: "Events are now persistent. Server
   restart, Lambda cold start — doesn't matter. The data survives. And with
   global tables, this data can replicate to an edge region for DDIL operations."

6. **When Devin writes CloudFormation**: "This is infrastructure-as-code.
   The entire architecture is version-controlled, repeatable, and auditable.
   You can deploy this to a new region in minutes, or to an edge environment
   via AWS Outposts."

7. **When Devin writes tests**: "Every function has tests that verify behavior
   parity with the legacy system. Your engineers can review the tests to confirm
   that the migration doesn't change any business logic."

---

## BACKUP PLAN

If the live demo hits technical issues (network, Devin latency, etc.):

1. Pre-run Devin on this exact prompt before the interview
2. Save the completed session
3. During the demo, you can show the pre-completed session and walk through
   Devin's output, pointing out the architectural decisions it made
4. Frame it as: "Let me show you what Devin produced when I gave it this
   exact prompt earlier today" — still demonstrates the capability

---

## DEMO TIMING (15 minutes)

- 0:00-2:00 — Show the legacy repo, briefly walk through the problems
- 2:00-3:00 — Paste the prompt into Devin
- 3:00-10:00 — Narrate as Devin works (plan → SNS/SQS → Lambda → DynamoDB → tests → CloudFormation)
- 10:00-13:00 — Walk through key outputs (focus on CloudFormation and test coverage)
- 13:00-15:00 — Summarize what Devin built vs. what a human engineer would spend a week doing
