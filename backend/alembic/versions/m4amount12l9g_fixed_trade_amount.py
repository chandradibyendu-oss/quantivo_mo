"""Store a fixed rupee amount as an optional quantity basis.

Revision ID: m4amount12l9g
Revises: l3protect11k8f
Create Date: 2026-11-01 22:40:00.000000

"""

import sqlalchemy as sa
from alembic import op

revision = "m4amount12l9g"
down_revision = "l3protect11k8f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "risk_profiles",
        sa.Column("quantity_basis", sa.String(length=16), nullable=False, server_default="risk"),
    )
    op.add_column(
        "risk_profiles",
        sa.Column("trade_amount_inr", sa.Numeric(precision=18, scale=2), nullable=True),
    )
    op.create_check_constraint(
        "ck_risk_profiles_quantity_basis_known",
        "risk_profiles",
        "quantity_basis IN ('risk', 'amount')",
    )
    op.create_check_constraint(
        "ck_risk_profiles_trade_amount_positive",
        "risk_profiles",
        "trade_amount_inr IS NULL OR trade_amount_inr > 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_risk_profiles_trade_amount_positive", "risk_profiles", type_="check")
    op.drop_constraint("ck_risk_profiles_quantity_basis_known", "risk_profiles", type_="check")
    op.drop_column("risk_profiles", "trade_amount_inr")
    op.drop_column("risk_profiles", "quantity_basis")
