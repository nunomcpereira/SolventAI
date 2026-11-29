"use client";

import { startTransition, type FormEvent } from "react";

/**
 * An onSubmit for a form run through useActionState that keeps what the person typed:
 * React 19 resets a form after its `action` runs, which wiped the fields when the
 * action came back with an error. The clicked button's name/value (e.g. `_op`) is kept.
 * Reset on success by changing the form's `key`.
 */
export function useKeepValuesSubmit(run: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const formData = new FormData(event.currentTarget, submitter);
    startTransition(() => run(formData));
  };
}
