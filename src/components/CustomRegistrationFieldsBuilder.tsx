import { CustomRegistrationField, RegistrationFieldType } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowDown, ArrowUp, FileUp, Plus, Trash2 } from 'lucide-react';

interface CustomRegistrationFieldsBuilderProps {
  fields: CustomRegistrationField[];
  onChange: (fields: CustomRegistrationField[]) => void;
}

interface PresetFieldTemplate {
  buttonLabel: string;
  label: string;
  type: RegistrationFieldType;
  placeholder?: string;
  required: boolean;
  options?: string[];
}

const PRESET_TEMPLATES: PresetFieldTemplate[] = [
  {
    buttonLabel: '10th Marks / %',
    label: '10th Marks / Percentage',
    type: 'text',
    placeholder: 'e.g. 92.5% or 555/600',
    required: true,
  },
  {
    buttonLabel: '12th / PUC Marks / %',
    label: '12th / PUC Marks / Percentage',
    type: 'text',
    placeholder: 'e.g. 88.4% or 530/600',
    required: true,
  },
  {
    buttonLabel: 'Entrance Test Name',
    label: 'Entrance Test Name',
    type: 'select',
    options: ['KCET', 'COMEDK', 'JEE Main', 'NEET', 'GATE', 'Other'],
    required: true,
  },
  {
    buttonLabel: 'Entrance Rank / Score',
    label: 'Entrance Test Rank / Score',
    type: 'text',
    placeholder: 'e.g. Rank 4520 / 145 Marks',
    required: true,
  },
  {
    buttonLabel: '10th Marks Card (Upload)',
    label: '10th Marks Card',
    type: 'file',
    placeholder: 'Upload 10th Marks Card (PDF or Image)',
    required: false,
  },
  {
    buttonLabel: '12th Marks Card (Upload)',
    label: '12th Marks Card',
    type: 'file',
    placeholder: 'Upload 12th Marks Card (PDF or Image)',
    required: false,
  },
  {
    buttonLabel: 'Entrance Score Card (Upload)',
    label: 'Entrance Test Score Card',
    type: 'file',
    placeholder: 'Upload Entrance Score / Rank Card (PDF or Image)',
    required: false,
  },
];

const createFieldId = () => `cf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

export function CustomRegistrationFieldsBuilder({
  fields,
  onChange,
}: CustomRegistrationFieldsBuilderProps) {
  const addField = (preset?: PresetFieldTemplate) => {
    const newField: CustomRegistrationField = preset
      ? {
          id: createFieldId(),
          label: preset.label,
          type: preset.type,
          placeholder: preset.placeholder || '',
          required: preset.required,
          options: preset.options ? [...preset.options] : undefined,
        }
      : {
          id: createFieldId(),
          label: '',
          type: 'text',
          placeholder: '',
          required: true,
        };
    onChange([...fields, newField]);
  };

  const updateField = (id: string, patch: Partial<CustomRegistrationField>) => {
    onChange(
      fields.map((field) => {
        if (field.id !== id) return field;
        const updated = { ...field, ...patch };
        if (patch.type === 'select' && !updated.options) {
          updated.options = ['Option 1', 'Option 2'];
        }
        if (patch.type && patch.type !== 'select') {
          delete updated.options;
        }
        return updated;
      })
    );
  };

  const removeField = (id: string) => {
    onChange(fields.filter((f) => f.id !== id));
  };

  const moveField = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChange(next);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle>Custom Registration Fields</CardTitle>
            <CardDescription>
              Collect extra student details, entrance test scores, or marks card uploads during registration
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => addField()}
            className="h-8 px-3 text-xs font-semibold bg-white text-[#008037] border-[#008037] hover:bg-[#008037] hover:text-white focus:bg-white focus:text-[#008037] shrink-0"
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Add Custom Field
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Quick Add Presets */}
        <div className="space-y-2">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Quick Add Student / Marks Card / Entrance Test Fields
          </Label>
          <div className="flex flex-wrap gap-1.5">
            {PRESET_TEMPLATES.map((preset) => (
              <Button
                key={preset.buttonLabel}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addField(preset)}
                className="h-7 px-2.5 text-xs font-medium bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-50 hover:text-emerald-950 hover:border-emerald-400 focus:bg-white focus:text-emerald-900"
              >
                {preset.type === 'file' ? (
                  <FileUp className="h-3 w-3 mr-1 text-emerald-700" />
                ) : (
                  <Plus className="h-3 w-3 mr-1 text-emerald-700" />
                )}
                {preset.buttonLabel}
              </Button>
            ))}
          </div>
        </div>

        {/* Field List */}
        {fields.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/30 p-4 text-center text-xs text-muted-foreground">
            No custom registration fields added yet. Students will fill only the standard details (Name, Email, Phone, College, USN, Department, Section). Click a preset above or &quot;Add Custom Field&quot; to collect marks cards, entrance test scores, or other student details.
          </div>
        ) : (
          <div className="space-y-3">
            {fields.map((field, idx) => (
              <div
                key={field.id}
                className="rounded-lg border border-emerald-200/80 bg-emerald-50/30 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-emerald-900 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded">
                    Field #{idx + 1}
                  </span>

                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5 mr-1">
                      <span className="text-xs font-medium text-muted-foreground">Required</span>
                      <Switch
                        checked={field.required}
                        onCheckedChange={(checked) => updateField(field.id, { required: checked })}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={idx === 0}
                      onClick={() => moveField(idx, -1)}
                      className="h-7 w-7 bg-white text-gray-700 border-gray-200 hover:bg-gray-100 hover:text-gray-900 focus:bg-white focus:text-gray-700"
                      title="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={idx === fields.length - 1}
                      onClick={() => moveField(idx, 1)}
                      className="h-7 w-7 bg-white text-gray-700 border-gray-200 hover:bg-gray-100 hover:text-gray-900 focus:bg-white focus:text-gray-700"
                      title="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => removeField(field.id)}
                      className="h-7 w-7 bg-white text-rose-600 border-rose-200 hover:bg-rose-600 hover:text-white hover:border-rose-600 focus:bg-white focus:text-rose-600"
                      title="Remove field"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Field Label *</Label>
                    <Input
                      placeholder="e.g. 12th Marks Card / Entrance Score"
                      value={field.label}
                      onChange={(e) => updateField(field.id, { label: e.target.value })}
                      className="h-9 bg-white text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Field Type</Label>
                    <select
                      aria-label="Field Type"
                      value={field.type}
                      onChange={(e) => updateField(field.id, { type: e.target.value as RegistrationFieldType })}
                      className="h-9 w-full rounded-md border border-input bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="text">Short Text (Marks / Rank / Roll No)</option>
                      <option value="number">Number (Score / Percentage)</option>
                      <option value="select">Dropdown Options (e.g. Entrance Test)</option>
                      <option value="date">Date (e.g. Date of Birth)</option>
                      <option value="textarea">Long Text (Address / Remarks)</option>
                      <option value="file">File Upload (Marks Card PDF / Image)</option>
                    </select>
                  </div>
                </div>

                {field.type === 'select' ? (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Dropdown Options (comma-separated) *</Label>
                    <Input
                      placeholder="e.g. KCET, COMEDK, JEE Main, NEET, Other"
                      value={(field.options || []).join(', ')}
                      onChange={(e) =>
                        updateField(field.id, {
                          options: e.target.value.split(',').map((opt) => opt.trimStart()),
                        })
                      }
                      onBlur={(e) =>
                        updateField(field.id, {
                          options: e.target.value
                            .split(',')
                            .map((opt) => opt.trim())
                            .filter(Boolean),
                        })
                      }
                      className="h-9 bg-white text-sm"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label className="text-xs">
                      {field.type === 'file' ? 'Upload Instructions (optional)' : 'Placeholder Text (optional)'}
                    </Label>
                    <Input
                      placeholder={
                        field.type === 'file'
                          ? 'e.g. Upload 10th / 12th Marks Card (PDF or Image, max 2MB)'
                          : 'e.g. Enter your entrance test score or rank'
                      }
                      value={field.placeholder || ''}
                      onChange={(e) => updateField(field.id, { placeholder: e.target.value })}
                      className="h-9 bg-white text-sm"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
