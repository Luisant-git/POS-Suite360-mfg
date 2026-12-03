import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Edit, Trash2, CheckCircle, Users, Grid, Maximize, Minimize, Search, Eye, DollarSign, Plus, X, Upload, Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import DeleteConfirmationModal from '../../components/DeleteConfirmationModal';
import api from '../../services/api';
import Select from 'react-select';
import toast from 'react-hot-toast';
import { useSettings } from '../../contexts/SettingsContext';
import LeaveConfirmModal from '../../components/LeaveConfirmModal';
import CustomerViewModal from '../../components/CustomerViewModal';
import CustomerRatesModal from '../../components/CustomerRatesModal';
import { useNavigate } from 'react-router-dom';

const indianStates = [
  "01 - Jammu & Kashmir", "02 - Himachal Pradesh", "03 - Punjab", "04 - Chandigarh",
  "05 - Uttarakhand", "06 - Haryana", "07 - Delhi", "08 - Rajasthan", "09 - Uttar Pradesh",
  "10 - Bihar", "11 - Sikkim", "12 - Arunachal Pradesh", "13 - Nagaland", "14 - Manipur",
  "15 - Mizoram", "16 - Tripura", "17 - Meghalaya", "18 - Assam", "19 - West Bengal",
  "20 - Jharkhand", "21 - Odisha", "22 - Chhattisgarh", "23 - Madhya Pradesh", "24 - Gujarat",
  "25 - Daman & Diu", "26 - Dadra & Nagar Haveli", "27 - Maharashtra", "29 - Karnataka",
  "30 - Goa", "31 - Lakshadweep", "32 - Kerala", "33 - Tamil Nadu", "34 - Puducherry",
  "35 - Andaman & Nicobar Islands", "36 - Telangana", "37 - Andhra Pradesh", "38 - Ladakh"
];

const customerSchema = z.object({
  name: z.string().min(1, 'Customer Name is required'),
  contactPerson: z.string().optional(),
  phone: z.string().min(1, 'Mobile Number is required'),
  email: z.string().email('Invalid email').optional().or(z.literal('')),
  address: z.string().optional(), // Billing Address
  state: z.string().min(1, 'State is required'),
  gstNumber: z.string().optional(),
  shippingAddress: z.string().optional(),
  openingBalance: z.coerce.number().default(0),
  openingBalanceType: z.string().default('Dr'),
  creditLimit: z.coerce.number().default(0),
  creditDays: z.coerce.number().default(30),
});

type CustomerFormValues = z.infer<typeof customerSchema>;

const Customers = () => {
  const [isLeaveModalOpen, setIsLeaveModalOpen] = useState(false);
  const navigate = useNavigate();

  const queryClient = useQueryClient();
  const [itemToDelete, setItemToDelete] = useState<any>(null);
  const [itemToView, setItemToView] = useState<any>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [isFullTable, setIsFullTable] = useState(false);
  const [selectedCustomerForRates, setSelectedCustomerForRates] = useState<any>(null);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<any[] | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importResult, setImportResult] = useState<{ created: number; updated: number; skipped: number; errors: any[] } | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const { formatCurrency, settings } = useSettings();

  const customerImportColumns = [
    'Customer Name',
    'Contact Person',
    'Mobile Number',
    'Email',
    'Billing Address',
    'State',
    'GST Number',
    'Shipping Address',
    'Opening Balance',
    'Balance Type',
    'Credit Limit',
    'Credit Days',
  ];

  const handleDownloadTemplate = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      customerImportColumns,
      ['Sample Customer', 'John Doe', '9876543210', 'info@sample.com', '123 Main Road, Salem - 636001', '33 - Tamil Nadu', '33AABCU9603R1ZM', '', 0, 'Dr', 0, 30],
    ]);
    ws['!cols'] = Array(customerImportColumns.length).fill({ wch: 20 });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');
    XLSX.writeFile(wb, 'customers_import_template.xlsx');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const data = new Uint8Array(ev.target!.result as ArrayBuffer);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (!rows.length) { toast.error('No data found in file'); return; }

      const dbAliasMap: Record<string, string> = {
        name: 'Customer Name',
        contactPerson: 'Contact Person',
        phone: 'Mobile Number',
        email: 'Email',
        address: 'Billing Address',
        state: 'State',
        gstNumber: 'GST Number',
        shippingAddress: 'Shipping Address',
        openingBalance: 'Opening Balance',
        openingBalanceType: 'Balance Type',
        creditLimit: 'Credit Limit',
        creditDays: 'Credit Days',
      };

      const filteredRows = rows.map(row => {
        const filteredRow: any = {};
        customerImportColumns.forEach(col => {
          const dbKey = Object.keys(dbAliasMap).find(k => dbAliasMap[k] === col);
          if (row[col] !== undefined) {
            filteredRow[col] = row[col];
          } else if (dbKey && row[dbKey] !== undefined) {
            filteredRow[col] = row[dbKey];
          }
        });
        return filteredRow;
      });

      if (filteredRows.length > 0 && Object.keys(filteredRows[0]).length === 0) {
        toast.error('No valid customer columns found in the uploaded file');
        return;
      }

      setImportResult(null);
      setImportProgress(0);
      setImportPreview(filteredRows);
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setIsImporting(true);
    setImportProgress(0);
    setImportResult(null);
    try {
      const res = await api.post('/customers/import', { customers: importPreview }, {
        onUploadProgress: (e) => {
          if (e.total) setImportProgress(Math.round((e.loaded / e.total) * 100));
        }
      });
      setImportProgress(100);
      setImportResult({ created: res.data.created, updated: res.data.updated, skipped: res.data.skipped, errors: res.data.errors || [] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Import failed');
    } finally {
      setIsImporting(false);
    }
  };

  const handleDownloadErrorReport = () => {
    if (!importResult?.errors?.length) return;
    const ws = XLSX.utils.json_to_sheet(importResult.errors);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Errors');
    XLSX.writeFile(wb, 'customer_import_error_report.xlsx');
  };

  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<CustomerFormValues>({
    resolver: zodResolver(customerSchema) as any,
    defaultValues: {
      name: '',
      contactPerson: '',
      phone: '',
      email: '',
      address: '',
      state: '',
      gstNumber: '',
      shippingAddress: '',
      openingBalance: '' as any,
      openingBalanceType: 'Dr',
      creditLimit: '' as any,
      creditDays: '' as any,
    }
  });

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ['customers'],
    queryFn: async () => (await api.get('/customers')).data
  });

  const filteredCustomers = customers.filter((c: any) => {
    if (searchTerm && !c.name.toLowerCase().includes(searchTerm.toLowerCase()) && !c.phone?.includes(searchTerm)) return false;
    return true;
  });

  const mutation = useMutation({
    mutationFn: async (data: CustomerFormValues) => {
      if (editingId) {
        return api.patch(`/customers/${editingId}`, data);
      }
      return api.post('/customers', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast.success(editingId ? 'Customer updated successfully!' : 'Customer added successfully!');
      reset();
      setEditingId(null);
      setIsMobileDrawerOpen(false);
    },
    onError: (err: any) => {
      console.error(err);
      toast.error(err?.response?.data?.message || 'Failed to save customer.');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/customers/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast.success('Customer deleted successfully');
      setItemToDelete(null);
    },
    onError: (err: any) => {
      console.error(err);
      toast.error('Failed to delete customer. It may be in use.');
      setItemToDelete(null);
    }
  });

  const onSubmit = (data: CustomerFormValues) => {
    mutation.mutate(data);
  };

  const handleAddNew = () => {
    setIsFullTable(false);
    setEditingId(null);
    reset({
      name: '',
      contactPerson: '',
      phone: '',
      email: '',
      address: '',
      state: '',
      gstNumber: '',
      shippingAddress: '',
      openingBalance: 0,
      openingBalanceType: 'Dr',
      creditLimit: 0,
      creditDays: 30,
    });
    setIsMobileDrawerOpen(true);
  };

  const onFormError = (errors: any) => {
    console.error(errors);
    toast.error('Please fill all required fields correctly.');
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F10') {
        e.preventDefault();
        handleSubmit(onSubmit as any, onFormError)();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSubmit, onSubmit]);

  const handleEdit = (customer: any) => {
    setIsFullTable(false);
    setEditingId(customer.id);
    setValue('name', customer.name);
    setValue('contactPerson', customer.contactPerson || '');
    setValue('phone', customer.phone || '');
    setValue('email', customer.email || '');
    setValue('address', customer.address || '');
    setValue('state', customer.state || '');
    setValue('gstNumber', customer.gstNumber || '');
    setValue('shippingAddress', customer.shippingAddress || '');
    setValue('openingBalance', Number(customer.openingBalance));
    setValue('openingBalanceType', customer.openingBalanceType || 'Dr');
    setValue('creditLimit', Number(customer.creditLimit));
    setValue('creditDays', Number(customer.creditDays));
    setIsMobileDrawerOpen(true);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName);
      if (e.key === 'Escape' && !isInput) {
        if (isMobileDrawerOpen) {
          setIsMobileDrawerOpen(false);
        } else if (typeof itemToDelete !== 'undefined' && itemToDelete) {
          setItemToDelete(null);
        } else if (isLeaveModalOpen) {
          setIsLeaveModalOpen(false);
        } else {
          setIsLeaveModalOpen(true);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [typeof itemToDelete !== 'undefined' ? itemToDelete : null, isLeaveModalOpen, isMobileDrawerOpen, navigate]);

  return (
    <div className="bg-transparent h-[calc(100vh-6rem)] grid grid-cols-1 xl:grid-cols-3 gap-4">

      {/* Mobile Drawer Backdrop */}
      {isMobileDrawerOpen && (
        <div 
          className="xl:hidden fixed inset-0 bg-black/50 z-40 backdrop-blur-xs transition-opacity duration-200"
          onClick={() => { setIsMobileDrawerOpen(false); setEditingId(null); reset(); }}
        />
      )}

      {/* Left Column: Form (Desktop: Inline Column, Mobile: Slide-over Right Drawer) */}
      {!isFullTable && (
        <div className={`
          bg-white border border-[#E6E9ED] shadow-sm rounded-sm flex flex-col h-full overflow-hidden
          xl:col-span-1 xl:static xl:z-auto xl:h-full xl:max-w-none xl:shadow-sm xl:rounded-sm xl:flex xl:flex-col
          ${isMobileDrawerOpen 
            ? 'fixed inset-y-0 right-0 z-50 w-full max-w-md shadow-2xl flex flex-col h-full overflow-hidden animate-in slide-in-from-right duration-200' 
            : 'hidden xl:flex'
          }
        `}>
          <div className="bg-[#EBF5FF] border-b border-[#3B82F6] px-4 py-2 flex items-center justify-between rounded-t-sm shrink-0">
            <div className="flex items-center gap-2">
              <Users size={16} className="text-[#1E3A8A]" />
              <h2 className="font-bold text-[14px] text-[#1E3A8A] uppercase">{editingId ? 'EDIT CUSTOMER' : 'CUSTOMER MASTER FORM'}</h2>
            </div>
            <button
              type="button"
              onClick={() => { setIsMobileDrawerOpen(false); setEditingId(null); reset(); }}
              className="xl:hidden p-1 rounded hover:bg-blue-100 text-[#1E3A8A]"
            >
              <X size={18} />
            </button>
          </div>

          <form onSubmit={handleSubmit(onSubmit as any, onFormError)} className="p-3 flex flex-col gap-2 overflow-y-auto custom-scrollbar flex-1">

            <div>
              <label className="block text-[12px] font-bold text-[#1F2937] mb-1">Customer Name *</label>
              <input
                {...register('name')}
                type="text"
                placeholder="Enter customer name"
                className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px]"
              />
              {errors.name && <span className="text-red-500 text-xs mt-1 block">{errors.name.message}</span>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[#1F2937] mb-1">Contact Person</label>
                <input
                  {...register('contactPerson')}
                  type="text"
                  className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-bold text-[#1F2937] mb-1">Mobile Number *</label>
                <input
                  {...register('phone')}
                  type="text"
                  className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px]"
                />
                {errors.phone && <span className="text-red-500 text-xs mt-1 block">{errors.phone.message}</span>}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[#1F2937] mb-1">Email Address</label>
                <input
                  {...register('email')}
                  type="email"
                  className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[#1F2937] mb-1">GST Number</label>
                <input
                  {...register('gstNumber')}
                  type="text"
                  placeholder="e.g. 33AABCG1234K1Z8"
                  className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[#1F2937] mb-1">Billing Address</label>
                <textarea
                  {...register('address')}
                  rows={3}
                  className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px] resize-none"
                ></textarea>
              </div>
              <div>
                <label className="block text-[12px] text-[#1F2937] mb-1">Shipping Address</label>
                <textarea
                  {...register('shippingAddress')}
                  rows={3}
                  className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px] resize-none"
                ></textarea>
              </div>
            </div>

            <div className="z-50 relative">
              <label className="block text-[12px] font-bold text-[#2563EB] mb-1">State (Searchable) *</label>
              <Controller
                name="state"
                control={control}
                render={({ field }) => (
                  <Select
                    {...field}
                    options={[
                      { value: '', label: 'Type state name / code...' },
                      ...indianStates.map((s) => ({ value: s, label: s }))
                    ]}
                    value={field.value ? { value: field.value, label: field.value } : null}
                    onChange={(val: any) => field.onChange(val?.value || '')}
                    className="text-[13px] font-medium"
                    placeholder="Select..."
                    styles={{
                      control: (base: any) => ({
                        ...base,
                        minHeight: '38px',
                        borderColor: '#CBD5E1',
                        borderRadius: '0.25rem',
                      }),
                      singleValue: (base: any) => ({
                        ...base,
                        color: '#000000',
                        fontWeight: 'bold',
                      }),
                      input: (base: any) => ({
                        ...base,
                        color: '#000000',
                      }),
                      option: (base: any, state: any) => ({
                        ...base,
                        color: state.isSelected ? '#ffffff' : '#000000',
                        backgroundColor: state.isSelected ? '#3B82F6' : base.backgroundColor,
                      })
                    }}
                  />
                )}
              />
              {errors.state && <span className="text-red-500 text-xs mt-1 block">{errors.state.message}</span>}
            </div>

            <div className="bg-[#F9FAFB] border border-[#E5E7EB] p-3 rounded-md">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                <div>
                  <label className="block text-[12px] text-[#1F2937] mb-1">Opening Bal</label>
                  <input
                    {...register('openingBalance')}
                    type="number"
                    placeholder="0"
                    className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px] text-right"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#1F2937] mb-1">Balance Type</label>
                  <select
                    {...register('openingBalanceType')}
                    className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px] bg-white"
                  >
                    <option value="Dr">Debit (Receivable)</option>
                    <option value="Cr">Credit (Payable)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#1F2937] mb-1">Credit Limit</label>
                  <input
                    {...register('creditLimit')}
                    type="number"
                    placeholder="0"
                    className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px] text-right"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#1F2937] mb-1">Credit Days</label>
                  <input
                    {...register('creditDays')}
                    type="number"
                    placeholder="30"
                    className="w-full px-3 py-1.5 border border-[#ccc] rounded shadow-inner focus:border-[#3B82F6] outline-none text-[13px] text-right"
                  />
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={mutation.isPending}
              className="w-full bg-[#16A34A] hover:bg-[#15803D] text-white font-bold py-2.5 rounded flex justify-center items-center gap-2 mt-2 transition-colors"
            >
              <CheckCircle size={16} />
              {editingId ? 'UPDATE CUSTOMER' : 'SAVE CUSTOMER (F10)'}
            </button>

            {editingId && (
              <button
                type="button"
                onClick={() => { reset(); setEditingId(null); setIsMobileDrawerOpen(false); }}
                className="w-full bg-gray-500 hover:bg-gray-600 text-white font-bold py-2 rounded flex justify-center items-center gap-2 transition-colors"
              >
                CANCEL EDIT
              </button>
            )}
          </form>
        </div>
      )}

      {/* Right Column: List */}
      <div className={`${isFullTable ? 'xl:col-span-3' : 'xl:col-span-2'} bg-white border border-[#E6E9ED] shadow-sm rounded-sm overflow-hidden flex flex-col h-full`}>
        <div className="bg-[#EBF5FF] border-b border-[#3B82F6] px-4 py-3 flex flex-col md:flex-row justify-between items-start md:items-center gap-3 md:gap-0">
          <div className="flex items-center justify-between w-full md:w-auto">
            <div className="flex items-center gap-2 text-[#1E3A8A]">
              <Grid size={16} className="text-[#1E3A8A]" />
              <h2 className="font-bold text-[14px]">CUSTOMER LIST</h2>
            </div>
            <div className="md:hidden bg-gray-500 text-white text-[11px] font-bold px-2 py-1 rounded-xl">
              {filteredCustomers.length} Customers
            </div>
          </div>

          <div className="flex items-center justify-between w-full md:w-auto gap-3">
            <div className="hidden md:block bg-gray-500 text-white text-[11px] font-bold px-2 py-1 rounded-xl">
              {filteredCustomers.length} Customers
            </div>
            <div className="flex flex-row flex-wrap items-center gap-2 w-full md:w-auto">
              <div className="relative flex-1 md:flex-none">
                <div className="absolute inset-y-0 left-0 pl-2 flex items-center pointer-events-none">
                  <Search size={14} className="text-gray-400" />
                </div>
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search customer by name or phone..."
                  className="pl-7 pr-3 py-1 border border-[#ccc] rounded text-[12px] w-full md:w-56 outline-none focus:border-[#3B82F6]"
                />
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="whitespace-nowrap px-2.5 py-1 border border-[#16A34A] rounded bg-white text-[#16A34A] text-[12px] font-bold hover:bg-green-50 flex items-center gap-1"
                title="Download Excel Template"
              >
                <Download size={13} />
                <span>Template</span>
              </button>
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="whitespace-nowrap px-2.5 py-1 border border-[#7C3AED] rounded bg-white text-[#7C3AED] text-[12px] font-bold hover:bg-purple-50 flex items-center gap-1"
                title="Import Customers from Excel"
              >
                <Upload size={13} />
                <span>Import</span>
              </button>
              <input ref={importFileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleImportFile} />
              <button
                type="button"
                onClick={handleAddNew}
                className="xl:hidden whitespace-nowrap bg-[#16A34A] hover:bg-[#15803D] text-white px-2.5 py-1 rounded text-[12px] font-bold flex items-center gap-1 shadow-sm transition-colors"
              >
                <Plus size={14} />
                <span>Add</span>
              </button>
              <button type="button"
                onClick={() => setIsFullTable(!isFullTable)}
                className="hidden xl:flex whitespace-nowrap text-[#3B82F6] hover:bg-white px-2 py-1 rounded text-[12px] font-bold items-center justify-center gap-1 transition-colors border border-[#3B82F6]"
              >
                {isFullTable ? <Minimize size={14} /> : <Maximize size={14} />}
                <span>{isFullTable ? 'Show Form' : 'View Full Table'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-auto overflow-x-auto">
          <table className="w-full text-left text-[13px] whitespace-nowrap min-w-[800px]">
            <thead>
              <tr className="bg-[#2A2A2A] text-white font-bold">
                <th className="px-3 py-2.5 border-r border-[#444] text-center w-8">#</th>
                <th className="px-3 py-2.5 border-r border-[#444]">Customer Name</th>
                <th className="px-3 py-2.5 border-r border-[#444] text-center">Mobile</th>
                <th className="px-3 py-2.5 border-r border-[#444]">Billing Address</th>
                <th className="px-3 py-2.5 border-r border-[#444] text-right">Opening Bal</th>
                <th className="px-3 py-2.5 text-center w-20">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="text-center p-4">Loading...</td></tr>
              ) : filteredCustomers.length === 0 ? (
                <tr><td colSpan={6} className="text-center p-4">No customers found.</td></tr>
              ) : (
                filteredCustomers.map((customer: any, index: number) => (
                  <tr key={customer.id} className={`border-b border-[#E5E7EB] ${index % 2 === 0 ? 'bg-white' : 'bg-[#F9F9F9]'} hover:bg-blue-50`}>
                    <td data-label="#" className="px-3 py-3 border-r border-[#E5E7EB] text-center font-bold text-black font-bold">{index + 1}</td>
                    <td data-label="Customer Name" className="px-3 py-3 border-r border-[#E5E7EB] font-bold text-[#3B82F6]">{customer.name}</td>
                    <td data-label="Mobile" className="px-3 py-3 border-r border-[#E5E7EB] text-center font-bold text-black font-bold">{customer.phone || '-'}</td>
                    <td data-label="Billing Address" className="px-3 py-3 border-r border-[#E5E7EB] text-black font-bold truncate max-w-[200px]">{customer.address || '-'}</td>
                    <td data-label="Opening Bal" className="px-3 py-3 border-r border-[#E5E7EB] text-right font-bold text-black font-bold">
                      {formatCurrency(customer.openingBalance)} ({customer.openingBalanceType})
                    </td>
                    <td data-label="Actions" className="px-3 py-3 text-center">
                      <div className="flex justify-center items-center gap-1.5">
                        {(settings?.enableCustomerWiseRate || (settings as any)?.enableCustomerRates) && (
                          <button type="button"
                            onClick={() => setSelectedCustomerForRates(customer)}
                            className="text-[#059669] border border-[#059669] rounded px-1.5 py-1 hover:bg-[#059669] hover:text-white transition-colors text-[11px] font-bold flex items-center gap-1"
                            title="Fix Product Rates"
                          >
                            <DollarSign size={12} /> Rates
                          </button>
                        )}
                        <button type="button"
                          onClick={() => setItemToView(customer)}
                          className="text-[#10B981] border border-[#10B981] rounded p-1 hover:bg-[#10B981] hover:text-white transition-colors"
                          title="View Customer"
                        >
                          <Eye size={12} />
                        </button>
                        <button type="button"
                          onClick={() => handleEdit(customer)}
                          className="text-[#3B82F6] border border-[#3B82F6] rounded p-1 hover:bg-[#3B82F6] hover:text-white transition-colors"
                          title="Edit Customer"
                        >
                          <Edit size={12} />
                        </button>
                        <button type="button"
                          onClick={() => {
                            setItemToDelete(customer);
                          }}
                          className="text-[#EF4444] border border-[#EF4444] rounded p-1 hover:bg-[#EF4444] hover:text-white transition-colors"
                          title="Delete Customer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        isOpen={!!itemToDelete}
        itemName={itemToDelete?.name}
        isDeleting={deleteMutation.isPending}
        onConfirm={() => {
          if (itemToDelete) {
            deleteMutation.mutate(itemToDelete.id);
          }
        }}
        onCancel={() => setItemToDelete(null)}
      />

      <LeaveConfirmModal
        isOpen={isLeaveModalOpen}
        onClose={() => setIsLeaveModalOpen(false)}
        onConfirm={() => navigate('/dashboard')}
      />

      <CustomerViewModal
        isOpen={!!itemToView}
        onClose={() => setItemToView(null)}
        customer={itemToView}
      />

      {/* Customer Fixed Rates Modal */}
      {selectedCustomerForRates && (
        <CustomerRatesModal
          customer={selectedCustomerForRates}
          onClose={() => setSelectedCustomerForRates(null)}
        />
      )}

      {/* Import Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white rounded-lg shadow-2xl w-full max-w-5xl max-h-[85vh] flex flex-col">
            <div className="bg-[#7C3AED] text-white px-4 py-3 rounded-t-lg flex justify-between items-center shrink-0">
              <span className="font-bold text-[14px] flex items-center gap-2"><Upload size={16} /> Import Preview — {importPreview.length} rows</span>
              {!isImporting && <button onClick={() => { setImportPreview(null); setImportResult(null); setImportProgress(0); }} className="hover:text-red-300"><X size={18} /></button>}
            </div>

            {isImporting ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4">
                <p className="font-bold text-[#7C3AED] text-[15px]">Uploading & Importing... {importProgress}%</p>
                <div className="w-full bg-gray-200 rounded-full h-4">
                  <div className="bg-[#7C3AED] h-4 rounded-full transition-all duration-300" style={{ width: `${importProgress}%` }} />
                </div>
                <p className="text-[12px] text-gray-500">Please wait, do not close this window.</p>
              </div>
            ) : importResult ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 gap-4">
                <p className="font-bold text-[15px] text-[#16A34A]">Import Complete!</p>
                <div className="grid grid-cols-3 gap-4 w-full max-w-md">
                  <div className="bg-green-50 border border-green-200 rounded p-3 text-center">
                    <p className="text-[22px] font-bold text-green-700">{importResult.created}</p>
                    <p className="text-[11px] text-green-600 font-bold">CREATED</p>
                  </div>
                  <div className="bg-blue-50 border border-blue-200 rounded p-3 text-center">
                    <p className="text-[22px] font-bold text-blue-700">{importResult.updated}</p>
                    <p className="text-[11px] text-blue-600 font-bold">UPDATED</p>
                  </div>
                  <div className="bg-gray-50 border border-gray-200 rounded p-3 text-center">
                    <p className="text-[22px] font-bold text-gray-600">{importResult.skipped}</p>
                    <p className="text-[11px] text-gray-500 font-bold">SKIPPED</p>
                  </div>
                </div>
                {importResult.errors.length > 0 && (
                  <div className="w-full max-w-md bg-red-50 border border-red-200 rounded p-3 text-center">
                    <p className="text-[14px] font-bold text-red-600">{importResult.errors.length} Errors found</p>
                    <button onClick={handleDownloadErrorReport} className="mt-2 px-4 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded text-[12px] flex items-center gap-1 mx-auto">
                      <Download size={13} /> Download Error Report
                    </button>
                  </div>
                )}
                <button onClick={() => { setImportPreview(null); setImportResult(null); setImportProgress(0); }} className="px-6 py-2 bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-bold rounded text-[12px]">Close</button>
              </div>
            ) : (
              <>
                <div className="overflow-auto flex-1 p-3">
                  <table className="w-full text-[11px] whitespace-nowrap border border-gray-200">
                    <thead className="bg-gray-100 sticky top-0">
                      <tr>{Object.keys(importPreview[0]).map(k => <th key={k} className="px-2 py-1.5 border border-gray-200 text-left font-bold">{k}</th>)}</tr>
                    </thead>
                    <tbody>
                      {importPreview.map((row, i) => (
                        <tr key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                          {Object.values(row).map((v: any, j) => <td key={j} className="px-2 py-1 border border-gray-100">{v}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 border-t flex justify-end gap-2 shrink-0">
                  <p className="text-[11px] text-gray-500 flex-1 self-center">Existing customers (matched by GST number or name) will be updated. New ones will be created.</p>
                  <button onClick={() => { setImportPreview(null); setImportResult(null); }} className="px-4 py-2 bg-gray-500 text-white font-bold rounded text-[12px]">Cancel</button>
                  <button onClick={handleConfirmImport} className="px-4 py-2 bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-bold rounded text-[12px] flex items-center gap-2">
                    <Upload size={13} /> Confirm Import ({importPreview.length} rows)
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
export default Customers;
