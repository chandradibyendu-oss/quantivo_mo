"""Store the order type and a lookup tag. One in-flight intent per call.

Revision ID: k2order10j7e
Revises: j1levels09i6d
Create Date: 2026-10-28 23:40:00.000000

"""

from alembic import op

revision = "k2order10j7e"
down_revision = "j1levels09i6d"
branch_labels = None
depends_on = None

_IN_FLIGHT = (
    "'proposed', 'awaiting_confirmation', 'submitting', 'submitted', 'accepted', "
    "'partially_filled', 'filled', 'protection_pending', 'protected', 'exit_pending'"
)
_STATUSES = (
    "'proposed', 'awaiting_confirmation', 'submitting', 'submitted', 'accepted', 'rejected', "
    "'partially_filled', 'filled', 'protection_pending', 'protected', 'exit_pending', "
    "'closed', 'cancelled', 'failed'"
)


def upgrade() -> None:
    op.execute("ALTER TABLE order_intents ADD COLUMN order_type varchar(8)")
    op.execute("UPDATE order_intents SET order_type = 'MARKET' WHERE order_type IS NULL")
    op.execute("ALTER TABLE order_intents ALTER COLUMN order_type SET NOT NULL")
    op.execute("ALTER TABLE order_intents ALTER COLUMN order_type SET DEFAULT 'MARKET'")
    op.execute("ALTER TABLE order_intents ADD COLUMN market_protection_percent integer")
    op.execute(
        "UPDATE order_intents SET market_protection_percent = 1 "
        "WHERE order_type = 'MARKET' AND market_protection_percent IS NULL"
    )
    op.execute("ALTER TABLE order_intents ADD COLUMN broker_tag varchar(20)")
    op.execute(
        "UPDATE order_intents SET broker_tag = substr(replace(id::text, '-', ''), 1, 20) "
        "WHERE broker_tag IS NULL"
    )
    op.execute("ALTER TABLE order_intents ALTER COLUMN broker_tag SET NOT NULL")
    op.execute(
        "ALTER TABLE order_intents ADD CONSTRAINT uq_order_intents_broker_tag UNIQUE (broker_tag)"
    )
    op.execute(
        "ALTER TABLE order_intents ADD CONSTRAINT ck_order_intents_order_type "
        "CHECK (order_type IN ('MARKET', 'LIMIT'))"
    )
    op.execute(
        "ALTER TABLE order_intents ADD CONSTRAINT ck_order_intents_market_protection "
        "CHECK ((order_type = 'LIMIT' AND market_protection_percent IS NULL) "
        "OR (order_type = 'MARKET' AND market_protection_percent BETWEEN 1 AND 20))"
    )
    op.execute("ALTER TABLE order_intents DROP CONSTRAINT IF EXISTS ck_order_intents_status")
    op.execute(
        "ALTER TABLE order_intents DROP CONSTRAINT IF EXISTS "
        "ck_order_intents_ck_order_intents_status"
    )
    op.execute(
        "ALTER TABLE order_intents ADD CONSTRAINT ck_order_intents_status "
        f"CHECK (status IN ({_STATUSES}))"
    )
    op.execute("DROP INDEX IF EXISTS uq_order_intents_open_signal")
    op.execute(
        "CREATE UNIQUE INDEX uq_order_intents_open_signal ON order_intents (user_id, signal_id) "
        f"WHERE status IN ({_IN_FLIGHT})"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_order_intents_open_signal")
    op.execute(
        "CREATE UNIQUE INDEX uq_order_intents_open_signal ON order_intents (user_id, signal_id) "
        "WHERE status = 'proposed'"
    )
    op.execute("UPDATE order_intents SET status = 'proposed' WHERE status = 'submitting'")
    op.execute("ALTER TABLE order_intents DROP CONSTRAINT IF EXISTS ck_order_intents_status")
    op.execute(
        "ALTER TABLE order_intents ADD CONSTRAINT ck_order_intents_status CHECK (status IN ("
        "'proposed', 'awaiting_confirmation', 'submitted', 'accepted', 'rejected', "
        "'partially_filled', 'filled', 'protection_pending', 'protected', 'exit_pending', "
        "'closed', 'cancelled', 'failed'))"
    )
    op.execute(
        "ALTER TABLE order_intents DROP CONSTRAINT IF EXISTS ck_order_intents_market_protection"
    )
    op.execute("ALTER TABLE order_intents DROP CONSTRAINT IF EXISTS ck_order_intents_order_type")
    op.execute("ALTER TABLE order_intents DROP CONSTRAINT IF EXISTS uq_order_intents_broker_tag")
    op.execute("ALTER TABLE order_intents DROP COLUMN IF EXISTS broker_tag")
    op.execute("ALTER TABLE order_intents DROP COLUMN IF EXISTS market_protection_percent")
    op.execute("ALTER TABLE order_intents DROP COLUMN IF EXISTS order_type")
