# Deployment Comparison — Local, AWS, and Azure

This is a qualitative Phase 2 comparison for the current Docker Compose
modular-monolith stack. Exact monthly prices are not included: region, uptime,
CPU/memory sizing, database storage, backup retention, and outbound traffic have
not been specified. Before choosing a cloud, enter the same workload and
retention assumptions into each provider's pricing calculator.

| Option | Cost profile | Scaling | Main risks |
|---|---|---|---|
| **Local Docker Compose** | Lowest new recurring cloud cost when suitable hardware already exists. Account for hardware, electricity, backups, and staff time. | Manual; one host is the main capacity and availability limit. | Host failure, manual recovery, limited geographic availability, and operational work concentrated on the team. |
| **AWS: ECS Fargate + Amazon RDS for PostgreSQL** | Variable usage charges for task CPU/memory and runtime, plus database instance, storage, backups, and network egress. A continuously running database and high availability increase baseline cost. | Increase task count/resources; scale the managed database within service limits. | Provider-specific configuration, IAM/network complexity, region-specific cost, and database connection/pool limits. |
| **Azure: Container Apps + Azure Database for PostgreSQL Flexible Server** | Variable container compute plus database compute, storage, backup, and egress. Minimum replicas and database availability settings affect the baseline. | Container replicas can scale with demand; database compute/storage can be increased separately. | Provider-specific identity/network setup, scale-to-zero suitability for latency-sensitive APIs, region-specific cost, and database connection/pool limits. |

## Recommendation

Keep the current local Compose deployment for development and demonstrations.
For a cloud pilot, compare AWS and Azure using the same region, expected
availability, database size, backup retention, and one-minute 100-payment/s
load assumptions. Pick the lower operational-risk option the team can monitor
and recover; do not choose on compute price alone. Keep biller calls outside
wallet/payment database transactions and verify that a biller outage does not
block other billers before declaring production readiness.

## Costing inputs still required

- Cloud region and required availability target
- App CPU/memory, minimum replicas, and expected monthly runtime
- PostgreSQL CPU/memory, storage growth, backups, and retention
- Network egress and monitoring/log retention
- Recovery objectives and who will operate the deployment
