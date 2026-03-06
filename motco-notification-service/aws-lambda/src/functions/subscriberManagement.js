/**
 * Subscriber Management Lambda Function
 *
 * Handles:
 *   POST   /api/subscribe               — Register a new subscriber
 *   DELETE /api/subscribe/:subscriberId  — Remove a subscriber
 *   GET    /api/subscribe                — List all subscribers
 *
 * Replaces the legacy in-memory subscriber storage with DynamoDB persistence.
 * Subscribers are now persisted across restarts and can be managed dynamically
 * without code changes or redeployment.
 */

const { v4: uuidv4 } = require('uuid');
const {
  storeSubscriber,
  getSubscriber,
  deleteSubscriber,
  listSubscribers,
} = require('../shared/dynamodb');
const { validateSubscriberPayload, buildResponse } = require('../shared/validation');

async function handler(event) {
  try {
    const httpMethod = event.httpMethod || event.requestContext?.http?.method;
    const pathParameters = event.pathParameters || {};

    switch (httpMethod) {
      case 'POST':
        return await handleSubscribe(event);
      case 'DELETE':
        return await handleUnsubscribe(pathParameters.subscriberId);
      case 'GET':
        return await handleListSubscribers();
      default:
        return buildResponse(405, { error: `Method ${httpMethod} not allowed` });
    }
  } catch (err) {
    console.error('Error in subscriber management:', err);
    return buildResponse(500, { error: 'Internal server error' });
  }
}

async function handleSubscribe(event) {
  const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

  // Validate input
  const validation = validateSubscriberPayload(body);
  if (!validation.valid) {
    return buildResponse(400, {
      error: 'Validation failed',
      details: validation.errors,
    });
  }

  const { name, endpoint, eventTypes, timeout } = body;

  const subscriber = {
    subscriberId: uuidv4(),
    name,
    endpoint,
    eventTypes: eventTypes || [],
    timeout: timeout || 5000,
    registeredAt: new Date().toISOString(),
    status: 'ACTIVE',
  };

  await storeSubscriber(subscriber);

  return buildResponse(201, {
    subscriberId: subscriber.subscriberId,
    name: subscriber.name,
    endpoint: subscriber.endpoint,
    eventTypes: subscriber.eventTypes,
    message: 'Subscriber registered successfully. Subscriptions are persisted in DynamoDB.',
  });
}

async function handleUnsubscribe(subscriberId) {
  if (!subscriberId) {
    return buildResponse(400, { error: 'Subscriber ID is required' });
  }

  const subscriber = await getSubscriber(subscriberId);

  if (!subscriber) {
    return buildResponse(404, { error: 'Subscriber not found' });
  }

  await deleteSubscriber(subscriberId);

  return buildResponse(200, {
    message: `Subscriber ${subscriber.name} removed`,
  });
}

async function handleListSubscribers() {
  const subscribers = await listSubscribers();

  return buildResponse(200, {
    count: subscribers.length,
    subscribers: subscribers.map((sub) => ({
      ...sub,
      type: 'DYNAMIC',
      note: 'Persisted in DynamoDB',
    })),
  });
}

module.exports = { handler };
