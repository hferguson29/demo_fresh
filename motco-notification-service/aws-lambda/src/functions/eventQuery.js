/**
 * Event Query Lambda Function
 *
 * Handles:
 *   GET /api/events/:id  — Retrieve a specific event with its delivery report
 *   GET /api/events       — List recent events (with optional type filter)
 *
 * Replaces the legacy in-memory event store queries with DynamoDB queries.
 * Uses GSI on type+createdAt for efficient filtered queries.
 */

const { getEvent, listEvents } = require('../shared/dynamodb');
const { buildResponse } = require('../shared/validation');

async function handler(event) {
  try {
    const pathParameters = event.pathParameters || {};
    const queryStringParameters = event.queryStringParameters || {};

    // GET /api/events/:id
    if (pathParameters.id) {
      const eventRecord = await getEvent(pathParameters.id);

      if (!eventRecord) {
        return buildResponse(404, { error: 'Event not found' });
      }

      // Map DynamoDB item back to legacy API response format
      return buildResponse(200, {
        id: eventRecord.eventId,
        type: eventRecord.type,
        tcn: eventRecord.tcn,
        sourceSystem: eventRecord.sourceSystem,
        sourceLocation: eventRecord.sourceLocation,
        priority: eventRecord.priority,
        payload: eventRecord.payload,
        createdAt: eventRecord.createdAt,
        deliveryReport: eventRecord.deliveryReport,
        status: eventRecord.status,
      });
    }

    // GET /api/events?type=MANIFEST_READY&limit=20
    const type = queryStringParameters.type;
    const limit = queryStringParameters.limit
      ? parseInt(queryStringParameters.limit, 10)
      : 50;

    const events = await listEvents({ type, limit });

    // Map DynamoDB items to legacy API response format
    const mappedEvents = events.map((e) => ({
      id: e.eventId,
      type: e.type,
      tcn: e.tcn,
      sourceSystem: e.sourceSystem,
      sourceLocation: e.sourceLocation,
      priority: e.priority,
      payload: e.payload,
      createdAt: e.createdAt,
      deliveryReport: e.deliveryReport,
      status: e.status,
    }));

    return buildResponse(200, {
      count: mappedEvents.length,
      events: mappedEvents,
    });
  } catch (err) {
    console.error('Error querying events:', err);
    return buildResponse(500, { error: 'Internal server error' });
  }
}

module.exports = { handler };
