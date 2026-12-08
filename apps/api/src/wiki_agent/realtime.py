import json
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress

import redis
import redis.asyncio as aioredis
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)


def answer_preview_channel(run_id: str, lease_token: str) -> str:
    return f"wiki_agent:answer_preview:{run_id}:{lease_token}"


def agent_run_channel(run_id: str) -> str:
    return f"wiki_agent:agent_run:{run_id}"


def publish_channel_message(redis_url: str, channel: str, payload: dict[str, object]) -> bool:
    client: redis.Redis | None = None
    try:
        client = redis.Redis.from_url(
            redis_url,
            socket_connect_timeout=0.5,
            socket_timeout=0.5,
            decode_responses=True,
        )
        client.publish(channel, json.dumps(payload, ensure_ascii=False))
        return True
    except RedisError:
        logger.debug("Redis publish skipped for channel %s", channel, exc_info=True)
        return False
    finally:
        if client is not None:
            with suppress(Exception):
                client.close()


@asynccontextmanager
async def subscribe_channel(
    redis_url: str,
    channel: str,
) -> AsyncIterator[aioredis.client.PubSub | None]:
    client: aioredis.Redis | None = None
    pubsub: aioredis.client.PubSub | None = None
    try:
        client = aioredis.from_url(
            redis_url,
            socket_connect_timeout=0.5,
            socket_timeout=1.5,
            decode_responses=True,
        )
        pubsub = client.pubsub()
        await pubsub.subscribe(channel)
    except (RedisError, OSError):
        logger.debug("Redis subscribe unavailable for %s; falling back to polling", channel)
        if pubsub is not None:
            with suppress(Exception):
                await pubsub.aclose()
        if client is not None:
            with suppress(Exception):
                await client.aclose()
        yield None
        return
    try:
        yield pubsub
    finally:
        with suppress(Exception):
            await pubsub.unsubscribe(channel)
        with suppress(Exception):
            await pubsub.aclose()
        with suppress(Exception):
            await client.aclose()
