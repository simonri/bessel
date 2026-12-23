import type {
  BankAccountSchema,
  CategorySchema,
  ListTransactionsData,
} from "@bessel/client";
import { Checkbox } from "@bessel/ui/components/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@bessel/ui/components/popover";
import { cn } from "@bessel/ui/lib/utils";
// Note: date range filter removed — month navigation in transactions.tsx handles date scoping
import { ChevronDown, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { OptionSelect, TextInput } from "@/components/ui-kit";
import { apiDate } from "@/lib/local-day";

export interface TransactionFilters {
  bank_account_id?: string[];
  category_id?: string[];
  uncategorized?: boolean;
  direction?: string;
  is_business?: boolean;
  /** Only purchases with no invoice or receipt kept yet. */
  missing_documents?: boolean;
  search?: string;
  /** Moves between the user's own accounts: shown by default, or hidden, or the only rows. */
  transfers?: "hide" | "only";
  /** Only transactions with any of these tags, across every month. */
  tag?: string[];
  /** Only transactions not yet reviewed, across every month. */
  to_review?: boolean;
  year?: number;
  month?: number;
}

/** The API query the filters ask for, shared by the list and its export. A
 *  search reaches across every month, so it leaves the month out. */
export function transactionFilterQuery(
  filters: TransactionFilters,
  month: { from: string; to: string },
) {
  // A search, a tag or what's left to review reaches across every month.
  const allMonths =
    !!filters.search || !!filters.to_review || !!filters.tag?.length;
  return {
    bank_account_id: filters.bank_account_id,
    category_id: filters.category_id,
    uncategorized: filters.uncategorized,
    direction: filters.direction,
    is_business: filters.is_business,
    missing_documents: filters.missing_documents,
    search: filters.search,
    tag: filters.tag,
    to_review: filters.to_review,
    transfers:
      filters.transfers === "only"
        ? true
        : filters.transfers === "hide"
          ? false
          : undefined,
    date_from: allMonths ? undefined : apiDate(month.from),
    date_to: allMonths ? undefined : apiDate(month.to),
  } satisfies NonNullable<ListTransactionsData["query"]>;
}

interface TransactionFiltersBarProps {
  filters: TransactionFilters;
  onFiltersChange: (filters: TransactionFilters) => void;
  accounts: BankAccountSchema[];
  categories: CategorySchema[];
  /** The user's tags, most used first. */
  tags: string[];
  /** How many wait to be reviewed, when known. */
  toReviewCount?: number;
}

function hasActiveFilters(filters: TransactionFilters): boolean {
  return !!(
    filters.bank_account_id?.length ||
    filters.category_id?.length ||
    filters.uncategorized ||
    filters.direction ||
    filters.is_business !== undefined ||
    filters.missing_documents ||
    filters.search ||
    filters.transfers ||
    filters.tag?.length ||
    filters.to_review
  );
}

const CHIP_CLASS =
  "flex h-8 shrink-0 items-center whitespace-nowrap gap-1.5 rounded-lg border px-3 text-12 font-medium transition-colors duration-150";
const CHIP_IDLE_CLASS =
  "border-white/10 bg-white/[0.03] text-white/55 hover:bg-white/[0.06] hover:text-white/85";
const CHIP_ACTIVE_CLASS =
  "border-primary-500/40 bg-primary-500/10 text-white/90";
const OPTION_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-13 text-white/80 transition-colors duration-150 hover:bg-white/[0.06]";

// ─── Account multi-select ────────────────────────────────────────────────────

function AccountDropdown({
  accounts,
  selected,
  onToggle,
  onClear,
}: {
  accounts: BankAccountSchema[];
  selected: string[];
  onToggle: (id: string) => void;
  onClear: () => void;
}) {
  const label =
    selected.length === 0
      ? "Account"
      : selected.length === 1
        ? (accounts.find((a) => a.id === selected[0])?.name ?? "Account")
        : `${selected.length} accounts`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            CHIP_CLASS,
            selected.length > 0 ? CHIP_ACTIVE_CLASS : CHIP_IDLE_CLASS,
          )}
        >
          <span className="max-w-32 truncate">{label}</span>
          {selected.length > 0 ? (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              className="-mr-1 rounded p-0.5 text-white/45 transition-colors duration-150 hover:bg-white/10 hover:text-white/90"
            >
              <X className="size-3" />
            </span>
          ) : (
            <ChevronDown className="size-3" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Accounts"
        align="start"
        className="w-56 p-1.5"
      >
        {accounts.length === 0 ? (
          <p className="py-2 text-center text-12 text-white/40">No accounts</p>
        ) : (
          accounts.map((acc) => (
            <label key={acc.id} className={OPTION_CLASS}>
              <Checkbox
                checked={selected.includes(acc.id)}
                onCheckedChange={() => onToggle(acc.id)}
              />
              <span className="truncate">{acc.name}</span>
            </label>
          ))
        )}
      </PopoverContent>
    </Popover>
  );
}

// ─── Category multi-select ───────────────────────────────────────────────────

function CategoryDropdown({
  categories,
  selected,
  uncategorized,
  onToggle,
  onToggleUncategorized,
  onClear,
}: {
  categories: CategorySchema[];
  selected: string[];
  uncategorized: boolean;
  onToggle: (id: string) => void;
  onToggleUncategorized: () => void;
  onClear: () => void;
}) {
  const totalActive = selected.length + (uncategorized ? 1 : 0);
  const label =
    totalActive === 0
      ? "Category"
      : totalActive === 1 && selected.length === 1
        ? (categories.find((c) => c.id === selected[0])?.name ?? "Category")
        : uncategorized && totalActive === 1
          ? "Uncategorized"
          : `${totalActive} categories`;

  const parents = categories.filter((c) => !c.parent_id);
  const childrenByParent = new Map<string, CategorySchema[]>();
  for (const cat of categories) {
    if (cat.parent_id) {
      const list = childrenByParent.get(cat.parent_id) ?? [];
      list.push(cat);
      childrenByParent.set(cat.parent_id, list);
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            CHIP_CLASS,
            totalActive > 0 ? CHIP_ACTIVE_CLASS : CHIP_IDLE_CLASS,
          )}
        >
          <span className="max-w-32 truncate">{label}</span>
          {totalActive > 0 ? (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              className="-mr-1 rounded p-0.5 text-white/45 transition-colors duration-150 hover:bg-white/10 hover:text-white/90"
            >
              <X className="size-3" />
            </span>
          ) : (
            <ChevronDown className="size-3" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Categories"
        align="start"
        className="max-h-72 w-60 overflow-y-auto p-1.5"
      >
        <label className={OPTION_CLASS}>
          <Checkbox
            checked={uncategorized}
            onCheckedChange={onToggleUncategorized}
          />
          <span className="text-white/50">Uncategorized</span>
        </label>
        {parents.map((parent) => {
          const kids = childrenByParent.get(parent.id) ?? [];
          if (kids.length === 0) return null;
          return (
            <div key={parent.id}>
              <div className="px-2 pt-2.5 pb-1 type-section text-white/40">
                {parent.name}
              </div>
              {kids.map((cat) => (
                <label key={cat.id} className={OPTION_CLASS}>
                  <Checkbox
                    checked={selected.includes(cat.id)}
                    onCheckedChange={() => onToggle(cat.id)}
                  />
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: cat.color }}
                  />
                  <span className="truncate">{cat.name}</span>
                </label>
              ))}
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

// ─── Direction toggle ────────────────────────────────────────────────────────

function DirectionToggle({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
}) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
      {(
        [
          { label: "All", value: undefined },
          { label: "Out", value: "debit" },
          { label: "In", value: "credit" },
        ] as const
      ).map((opt) => (
        <button
          key={opt.label}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cn(
            "h-full rounded-md px-2.5 text-12 font-medium transition-colors duration-150",
            value === opt.value
              ? "bg-white/12 text-white/90"
              : "text-white/50 hover:bg-white/[0.06] hover:text-white/85",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

// ─── Everything narrower ─────────────────────────────────────────────────────

const TRANSFER_OPTIONS: {
  label: string;
  value: "shown" | "hide" | "only";
}[] = [
  { label: "Shown", value: "shown" },
  { label: "Hidden", value: "hide" },
  { label: "Only these", value: "only" },
];

function MoreFilters({
  filters,
  tags,
  toReviewCount,
  onChange,
}: {
  filters: TransactionFilters;
  tags: string[];
  toReviewCount?: number;
  onChange: (change: Partial<TransactionFilters>) => void;
}) {
  const picked = filters.tag ?? [];
  const active = [
    filters.to_review,
    filters.is_business,
    filters.missing_documents,
    filters.transfers,
    picked.length > 0,
  ].filter(Boolean).length;
  const toggles = [
    {
      label: "To review",
      detail: toReviewCount || null,
      checked: filters.to_review,
      set: (on: true | undefined) => onChange({ to_review: on }),
    },
    {
      label: "Company only",
      detail: null,
      checked: filters.is_business,
      set: (on: true | undefined) => onChange({ is_business: on }),
    },
    {
      label: "No receipt yet",
      detail: null,
      checked: filters.missing_documents,
      set: (on: true | undefined) => onChange({ missing_documents: on }),
    },
  ];
  // A picked tag stays listed even if nothing carries it any more.
  const tagOptions = [...picked.filter((t) => !tags.includes(t)), ...tags];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            CHIP_CLASS,
            active > 0 ? CHIP_ACTIVE_CLASS : CHIP_IDLE_CLASS,
          )}
        >
          More filters
          {active > 0 ? (
            <span className="tabular-nums text-primary-300">{active}</span>
          ) : (
            <ChevronDown className="size-3" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="More filters"
        align="start"
        className="max-h-96 w-64 overflow-y-auto p-1.5"
      >
        {toggles.map(({ label, detail, checked, set }) => (
          <label key={label} className={OPTION_CLASS}>
            <Checkbox
              checked={checked === true}
              onCheckedChange={(on) => set(on === true ? true : undefined)}
            />
            <span className="flex-1">{label}</span>
            {detail && (
              <span className="text-12 tabular-nums text-white/45">
                {detail}
              </span>
            )}
          </label>
        ))}
        <div className="flex items-center gap-2.5 px-2 py-1.5 text-13 text-white/80">
          <span className="flex-1">Own transfers</span>
          <OptionSelect
            aria-label="Own transfers"
            size="sm"
            className="w-auto"
            value={filters.transfers ?? "shown"}
            onChange={(value) =>
              onChange({ transfers: value === "shown" ? undefined : value })
            }
            options={TRANSFER_OPTIONS}
          />
        </div>
        {tagOptions.length > 0 && (
          <fieldset>
            <legend className="px-2 pt-2.5 pb-1 type-section text-white/40">
              Tags
            </legend>
            {tagOptions.map((tag) => (
              <label key={tag} className={OPTION_CLASS}>
                <Checkbox
                  checked={picked.includes(tag)}
                  onCheckedChange={() => {
                    const next = picked.includes(tag)
                      ? picked.filter((t) => t !== tag)
                      : [...picked, tag];
                    onChange({ tag: next.length ? next : undefined });
                  }}
                />
                <span className="truncate">{tag}</span>
              </label>
            ))}
          </fieldset>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ─── Search input ────────────────────────────────────────────────────────────

function SearchInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative w-full min-w-0 @2xl:w-48 @2xl:shrink-0">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-white/35" />
      <TextInput
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search…"
        className="pr-7 pl-8"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-white/40 transition-colors duration-150 hover:bg-white/10 hover:text-white/85"
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

// ─── Main filter bar ─────────────────────────────────────────────────────────

export function TransactionFiltersBar({
  filters,
  onFiltersChange,
  accounts,
  categories,
  tags,
  toReviewCount,
}: TransactionFiltersBarProps) {
  const [searchValue, setSearchValue] = useState(filters.search ?? "");
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout>>(null);
  // A link elsewhere on the page (a merchant, say) can set the search too.
  useEffect(() => {
    setSearchValue(filters.search ?? "");
  }, [filters.search]);
  const active = hasActiveFilters(filters);

  const toggleArrayFilter = (
    key: "bank_account_id" | "category_id",
    id: string,
  ) => {
    const current = filters[key] ?? [];
    const next = current.includes(id)
      ? current.filter((v) => v !== id)
      : [...current, id];
    onFiltersChange({ ...filters, [key]: next.length ? next : undefined });
  };

  const handleSearchChange = (val: string) => {
    setSearchValue(val);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      onFiltersChange({ ...filters, search: val.trim() || undefined });
    }, 300);
  };

  return (
    <div className="flex flex-col gap-2 @2xl:flex-row @2xl:items-center">
      <SearchInput value={searchValue} onChange={handleSearchChange} />
      {/* One row that scrolls sideways when narrow, instead of wrapping into three. */}
      <div className="-mx-1 flex min-w-0 items-center gap-2 overflow-x-auto px-1 pb-1 @2xl:pb-0">
        <AccountDropdown
          accounts={accounts}
          selected={filters.bank_account_id ?? []}
          onToggle={(id) => toggleArrayFilter("bank_account_id", id)}
          onClear={() =>
            onFiltersChange({ ...filters, bank_account_id: undefined })
          }
        />

        <CategoryDropdown
          categories={categories}
          selected={filters.category_id ?? []}
          uncategorized={filters.uncategorized ?? false}
          onToggle={(id) => {
            if (filters.uncategorized) {
              onFiltersChange({ ...filters, uncategorized: undefined });
            }
            toggleArrayFilter("category_id", id);
          }}
          onToggleUncategorized={() =>
            onFiltersChange({
              ...filters,
              uncategorized: !filters.uncategorized ? true : undefined,
              category_id: !filters.uncategorized
                ? undefined
                : filters.category_id,
            })
          }
          onClear={() =>
            onFiltersChange({
              ...filters,
              category_id: undefined,
              uncategorized: undefined,
            })
          }
        />

        <DirectionToggle
          value={filters.direction}
          onChange={(d) => onFiltersChange({ ...filters, direction: d })}
        />

        <MoreFilters
          filters={filters}
          tags={tags}
          toReviewCount={toReviewCount}
          onChange={(change) => onFiltersChange({ ...filters, ...change })}
        />

        {active && (
          <button
            type="button"
            className="flex h-8 items-center gap-1 rounded-md px-2 text-12 font-medium text-white/45 transition-colors duration-150 hover:bg-white/[0.06] hover:text-white/85"
            onClick={() => {
              setSearchValue("");
              onFiltersChange({});
            }}
          >
            <X className="size-3.5" />
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
