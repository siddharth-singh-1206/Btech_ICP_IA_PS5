import React, { useEffect, useId, useState } from 'react';

function getSuggestionText(item) {
  if (typeof item === 'string') {
    return { primary: item, secondary: '' };
  }
  const primary =
    item?.name ||
    item?.title ||
    item?.label ||
    item?.address ||
    item?.displayName ||
    item?.display_name ||
    '';
  const secondary = item?.subtitle || (item?.name && item?.address ? item.address : '');
  return { primary, secondary };
}

export default function DropSelector({
  value = '',
  selectedAddress,
  suggestions = [],
  onChange,
  onSelectSuggestion,
  onClear,
  onFocus,
  isLoading = false,
  error = '',
  emptyMessage = 'No matching destinations found.',
  disabled = false,
  placeholder = 'Where to?',
  label = 'Destination',
  inputRef,
  className = '',
}) {
  const generatedId = useId();
  const inputId = `drop-selector-${generatedId}`;
  const listboxId = `${inputId}-listbox`;
  const errorId = `${inputId}-error`;

  const [isFocused, setIsFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const displayValue = selectedAddress !== undefined ? selectedAddress : value;
  const hasValue = Boolean(displayValue && displayValue.trim().length > 0);
  const showDropdown =
    isFocused && !disabled && (isLoading || suggestions.length > 0 || (hasValue && !error));

  useEffect(() => {
    setActiveIndex(-1);
  }, [suggestions]);

  function handleKeyDown(e) {
    if (!showDropdown || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0 && suggestions[activeIndex]) {
      e.preventDefault();
      handleSuggestionPick(suggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      setIsFocused(false);
      setActiveIndex(-1);
    }
  }

  function handleInputChange(e) {
    if (typeof onChange === 'function') {
      onChange(e.target.value);
    }
  }

  function handleClear() {
    if (typeof onClear === 'function') {
      onClear();
    } else if (typeof onChange === 'function') {
      onChange('');
    }
  }

  function handleSuggestionPick(suggestion) {
    setIsFocused(false);
    if (typeof onSelectSuggestion === 'function') {
      onSelectSuggestion(suggestion);
    }
  }

  return (
    <div className={`relative w-full ${className}`}>
      <label
        htmlFor={inputId}
        className="text-xs font-semibold uppercase tracking-wider text-neutral-600 flex items-center gap-1.5 mb-1"
      >
        <span
          className="inline-block w-2.5 h-2.5 rounded-sm bg-[#111111] ring-2 ring-[#FFD400]/60"
          aria-hidden="true"
        />
        {label}
      </label>

      <div
        className={`flex items-center gap-1.5 bg-[#FFFFFF] border rounded-xl px-3 min-h-[44px] transition ${
          error
            ? 'border-[#DC2626] ring-2 ring-[#DC2626]/15'
            : 'border-neutral-300 focus-within:border-[#111111] focus-within:ring-2 focus-within:ring-[#FFD400]/40'
        } ${disabled ? 'bg-neutral-100 opacity-75' : ''}`}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={showDropdown ? listboxId : undefined}
          aria-activedescendant={
            showDropdown && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
          }
          aria-autocomplete="list"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          value={displayValue}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onFocus={(e) => {
            setIsFocused(true);
            if (typeof onFocus === 'function') onFocus(e);
          }}
          onBlur={() => {
            // Delay closing slightly so suggestion mousedown/click registers cleanly
            setTimeout(() => setIsFocused(false), 150);
          }}
          placeholder={placeholder}
          disabled={disabled}
          className="w-full bg-transparent text-sm text-[#111111] placeholder:text-neutral-400 focus:outline-none py-2"
        />

        {isLoading && (
          <span
            className="w-4 h-4 shrink-0 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
            aria-label="Searching destinations"
          />
        )}

        {hasValue && !disabled && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear destination"
            className="min-w-[32px] min-h-[32px] shrink-0 rounded-lg text-neutral-500 hover:text-[#111111] hover:bg-neutral-100 text-sm font-bold flex items-center justify-center transition"
          >
            ✕
          </button>
        )}
      </div>

      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs font-medium text-[#DC2626]">
          {error}
        </p>
      )}

      {showDropdown && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Destination suggestions"
          className="mt-1.5 w-full bg-[#FFFFFF] border border-neutral-200 rounded-xl shadow-lg overflow-hidden max-h-60 overflow-y-auto z-30"
        >
          {isLoading ? (
            <div className="px-3.5 py-3 text-xs text-neutral-600 flex items-center gap-2">
              <span
                className="w-3.5 h-3.5 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
                aria-hidden="true"
              />
              Searching places...
            </div>
          ) : suggestions.length > 0 ? (
            <ul className="divide-y divide-neutral-100">
              {suggestions.map((item, idx) => {
                const { primary, secondary } = getSuggestionText(item);
                const key = item?.id || item?.place_id || `${primary}-${idx}`;
                const isActive = idx === activeIndex;
                return (
                  <li key={key} id={`${listboxId}-opt-${idx}`} role="option" aria-selected={isActive}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSuggestionPick(item)}
                      className={`w-full text-left px-3.5 py-2.5 min-h-[44px] hover:bg-[#FFD400]/20 focus:bg-[#FFD400]/20 focus:outline-none transition flex items-start gap-2.5 ${
                        isActive ? 'bg-[#FFD400]/25' : ''
                      }`}
                    >
                      <span
                        className="mt-0.5 w-5 h-5 rounded-full bg-neutral-100 text-[#111111] text-xs font-bold flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        ⌖
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-[#111111] truncate">
                          {primary}
                        </span>
                        {secondary && (
                          <span className="block text-xs text-neutral-500 truncate">
                            {secondary}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-3.5 py-3 text-xs text-neutral-500">
              {emptyMessage}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
