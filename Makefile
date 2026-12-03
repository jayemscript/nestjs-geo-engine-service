generate_migration:
	npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:generate -d src/infrastructure/database/data-source.ts src/migrations/$(name)

empty_migration:
	npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:create src/migrations/$(name)

run_migration:
	npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:run -d src/infrastructure/database/data-source.ts

show_migration:
	npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:show -d src/infrastructure/database/data-source.ts

revert_migration:
	npx ts-node -r tsconfig-paths/register ./node_modules/typeorm/cli.js migration:revert -d src/infrastructure/database/data-source.ts

seed_address: run_migration
	npx ts-node -r tsconfig-paths/register src/seed/seed-address.ts

# Example: make geocoding_seed file=philippines-latest.osm.pbf
geocoding_seed:
	npm run geocoding:seed -- --file "$(file)"

# Examples:
# make app_create slug=food-customer name="Food Customer App" client_type=web
# make app_create slug=food-courier name="Food Courier App" client_type=mobile expires_at="2027-01-01T00:00:00Z"
app_create:
	npm run app -- create "$(slug)" "$(name)" "$(client_type)" $(if $(expires_at),--expires-at "$(expires_at)")

# Examples:
# make app_issue slug=food-customer
# make app_issue slug=food-customer expires_at="2027-01-01T00:00:00Z"
app_issue:
	npm run app -- issue "$(slug)" $(if $(expires_at),--expires-at "$(expires_at)")

# Example: make app_revoke credential_id=00000000-0000-4000-8000-000000000000
app_revoke:
	npm run app -- revoke "$(credential_id)"

# Example: make app_expire credential_id=00000000-0000-4000-8000-000000000000
app_expire:
	npm run app -- expire "$(credential_id)"

app_seed_dev:
	npm run app -- seed-dev

build:
	pnpm build
dev:
	pnpm start:dev
prod:
	pnpm build && pnpm start

test-e2e:
	pnpm test:e2e

